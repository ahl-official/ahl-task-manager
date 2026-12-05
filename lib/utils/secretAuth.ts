import { timingSafeEqual } from 'crypto';

/**
 * Constant-time comparison for server-to-server secrets.
 * Rejects missing, empty, or different-length values without short-circuiting.
 */
export function constantTimeSecretEqual(
  supplied: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (!supplied || !expected) return false;
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  return suppliedBuf.length === expectedBuf.length && timingSafeEqual(suppliedBuf, expectedBuf);
}

/**
 * Checks whether a supplied credential matches any non-empty expected secret
 * in constant time without short-circuiting across candidates.
 */
export function isAuthorizedSecret(
  supplied: string | null | undefined,
  candidates: Array<string | null | undefined>,
): boolean {
  if (!supplied) return false;
  let matched = false;
  for (const candidate of candidates) {
    if (constantTimeSecretEqual(supplied, candidate)) {
      matched = true;
    }
  }
  return matched;
}
