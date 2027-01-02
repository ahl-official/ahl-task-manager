// Updates for the recorder app. Public on purpose: a phone checks before anyone logs in, and
// the app file holds no secrets. android-recorder/publish-update.ps1 puts both files in R2.
const FILES = {
  '/app/latest': { key: 'app/latest.json', type: 'application/json; charset=utf-8' },
  '/app/ahl-record.apk': { key: 'app/ahl-record.apk', type: 'application/vnd.android.package-archive' },
};

export async function routeAppUpdate(req, env, url) {
  const file = FILES[url.pathname];
  if (!file || req.method !== 'GET') return null;
  const object = env.RECORDINGS && await env.RECORDINGS.get(file.key);
  if (!object) return new Response('No update published', { status: 404 });
  return new Response(object.body, { headers: { 'content-type': file.type, 'cache-control': 'no-store' } });
}
