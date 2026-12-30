import { clearMisCache } from '@/lib/mis/cache';
import { clearFirestoreReadCache } from '@/lib/firebase/readCache';

const API_URL = (process.env.CLOUDFLARE_API_URL || process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL || '').trim();
const API_SECRET = (process.env.CLOUDFLARE_API_SECRET || process.env.API_SHARED_SECRET || process.env.CRON_SECRET || '').trim();


export class CloudflareApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'CloudflareApiError';
    this.status = status;
  }
}

type ApiEnvelope<T> = {
  success: boolean;
  data?: T;
  error?: string;
};

export function hasCloudflareApi() {
  return !!API_URL;
}

// Generous enough to cover D1-backed reads/writes and the occasional heavier
// aggregation call, but short enough that a dropped connection to the Worker
// fails fast with a clear error instead of hanging until the platform's own
// request timeout kills it.
const DEFAULT_TIMEOUT_MS = 20_000;

export async function cfApi<T>(
  path: string,
  init: RequestInit = {},
  options: { auth?: boolean; fallback?: T; timeoutMs?: number } = {},
): Promise<T> {
  if (!API_URL) {
    if ('fallback' in options) return options.fallback as T;
    throw new CloudflareApiError('CLOUDFLARE_API_URL is not configured', 500);
  }

  const headers = new Headers(init.headers);
  headers.set('content-type', headers.get('content-type') || 'application/json');
  if (options.auth !== false && API_SECRET) headers.set('authorization', `Bearer ${API_SECRET}`);

  let res: Response;
  try {
    res = await fetch(`${API_URL.replace(/\/$/, '')}${path}`, {
      ...init,
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new CloudflareApiError(`Cloudflare API request timed out: ${path}`, 504);
    }
    throw err;
  }

  const payload = await res.json().catch(() => ({ success: false, error: res.statusText })) as ApiEnvelope<T>;
  if (!res.ok || !payload.success) {
    throw new CloudflareApiError(payload.error || 'Cloudflare API request failed', res.status);
  }

  if (init.method && !['GET', 'HEAD'].includes(init.method.toUpperCase())) {
    clearMisCache();
    clearFirestoreReadCache('scores:');
    clearFirestoreReadCache('revisions:');
    clearFirestoreReadCache('tasks:');
  }
  return payload.data as T;
}

/** For audio and other non-JSON bodies: the Worker's response as it is. */
export async function cfRaw(path: string, init: RequestInit = {}): Promise<Response> {
  if (!API_URL) throw new CloudflareApiError('CLOUDFLARE_API_URL is not configured', 500);
  const headers = new Headers(init.headers);
  if (API_SECRET) headers.set('authorization', `Bearer ${API_SECRET}`);
  return fetch(`${API_URL.replace(/\/$/, '')}${path}`, {
    ...init,
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
}

export async function cfEnvelope<T>(
  path: string,
  init: RequestInit = {},
  options: { auth?: boolean } = {},
): Promise<ApiEnvelope<T>> {
  try {
    const data = await cfApi<T>(path, init, options);
    return { success: true, data };
  } catch (err: any) {
    return { success: false, error: err.message || 'Request failed' };
  }
}
