// Meeting audio, kept for the developer in R2 as the pieces the phone uploads:
// recordings/<id>/<part>.aac. The pieces are cut on AAC frame boundaries, so joining them in
// order gives back the recording. The developer's own site at /dev plays and deletes them; it is
// not part of the task manager and has its own key (DEV_ADMIN_KEY).
const json = (data, init = {}) => new Response(JSON.stringify(data), { ...init, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...(init.headers || {}) } });
const fail = (error, status) => json({ success: false, error }, { status });

const STORE_PATH = /^\/recordings\/([\w-]{8,64})\/parts\/(\d{1,3})$/;
const keyFor = (id, part) => `recordings/${id}/${String(part).padStart(3, '0')}.aac`;

// Used by the task manager server (behind the shared secret) to save one part.
export async function routeRecordings(req, env, url) {
  const match = url.pathname.match(STORE_PATH);
  if (!match || req.method !== 'PUT') return null;
  if (!env.RECORDINGS) return fail('Recording storage is not set up', 501);
  const audio = await req.arrayBuffer();
  if (!audio.byteLength) return fail('Empty audio', 400);
  // The same part sent again simply replaces itself, so retries are harmless.
  await env.RECORDINGS.put(keyFor(match[1], match[2]), audio, {
    httpMetadata: { contentType: 'audio/aac' },
    customMetadata: { createdAt: String(Number(url.searchParams.get('createdAt')) || Date.now()) },
  });
  return json({ success: true, data: { bytes: audio.byteLength } }, { status: 201 });
}

async function listParts(env, prefix) {
  const objects = [];
  let cursor;
  do {
    const page = await env.RECORDINGS.list({ prefix, cursor, include: ['customMetadata'] });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

async function listRecordings(env) {
  const found = new Map();
  for (const object of await listParts(env, 'recordings/')) {
    const [, id, file] = object.key.split('/');
    const item = found.get(id) || { id, createdAt: Number(object.customMetadata?.createdAt) || Date.parse(object.uploaded), bytes: 0, parts: [], tasks: 0 };
    item.bytes += object.size;
    item.parts.push(Number(file.slice(0, 3)));
    found.set(id, item);
  }
  try {
    const rows = await env.DB.prepare('SELECT batch_id, COUNT(*) AS n FROM voice_drafts GROUP BY batch_id').all();
    for (const row of rows.results || []) if (found.has(row.batch_id)) found.get(row.batch_id).tasks = row.n;
  } catch { /* no drafts saved yet */ }
  return [...found.values()].sort((a, b) => b.createdAt - a.createdAt);
}

export async function routeDevSite(req, env, url, sameKey) {
  if (url.pathname !== '/dev' && !url.pathname.startsWith('/dev/')) return null;
  if (url.pathname === '/dev' && req.method === 'GET') {
    return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' } });
  }
  if (!env.DEV_ADMIN_KEY) return fail('DEV_ADMIN_KEY is not set', 503);
  if (!sameKey(req.headers.get('x-dev-key') || '', String(env.DEV_ADMIN_KEY))) return fail('Wrong key', 401);
  if (!env.RECORDINGS) return fail('Recording storage is not set up', 501);

  if (url.pathname === '/dev/api/recordings' && req.method === 'GET') {
    return json({ success: true, data: await listRecordings(env) });
  }
  const part = url.pathname.match(/^\/dev\/api\/recordings\/([\w-]{8,64})\/(\d{1,3})$/);
  if (part && req.method === 'GET') {
    const object = await env.RECORDINGS.get(keyFor(part[1], part[2]));
    if (!object) return fail('Recording not found', 404);
    return new Response(object.body, { headers: { 'content-type': 'audio/aac', 'cache-control': 'private, no-store' } });
  }
  const one = url.pathname.match(/^\/dev\/api\/recordings\/([\w-]{8,64})$/);
  if (one && req.method === 'DELETE') {
    const keys = (await listParts(env, `recordings/${one[1]}/`)).map((object) => object.key);
    if (!keys.length) return fail('Recording not found', 404);
    await env.RECORDINGS.delete(keys);
    return json({ success: true, data: { deleted: keys.length } });
  }
  return fail('Not found', 404);
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AHL Recordings - developer</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f6f7f9; color: #111827; font: 15px/1.45 system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 16px; }
  h1 { font-size: 20px; margin: 8px 0 2px; }
  p { margin: 0; }
  .muted { color: #6b7280; font-size: 13px; }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 14px; padding: 14px; margin-top: 12px; }
  input, button { font: inherit; min-height: 44px; border-radius: 10px; border: 1px solid #d1d5db; padding: 8px 12px; background: #fff; }
  input { width: 100%; }
  button { cursor: pointer; }
  button.main { background: #4f46e5; border-color: #4f46e5; color: #fff; }
  button.danger { color: #b91c1c; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
  .row > * { flex: 1 1 120px; }
  audio { width: 100%; margin-top: 10px; }
  .error { color: #b91c1c; margin-top: 10px; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1>Meeting recordings</h1>
  <p class="muted">Developer only</p>
  <form id="login" class="card" hidden>
    <input id="key" type="password" placeholder="Developer key" autocomplete="current-password" required>
    <div class="row"><button class="main">Open</button></div>
  </form>
  <div id="app" hidden>
    <div class="card">
      <div class="row" style="margin-top:0"><input id="day" type="date" aria-label="Show one day"><button id="refresh">Refresh</button><button id="out">Lock</button></div>
      <p id="total" class="muted" style="margin-top:10px"></p>
    </div>
    <div id="list"></div>
  </div>
  <p id="error" class="error" role="alert"></p>
</main>
<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var key = sessionStorage.getItem('devKey') || '';
  var all = [];

  function show(open) { $('login').hidden = open; $('app').hidden = !open; }
  function el(tag, text, cls) { var n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; }

  function call(path, method) {
    return fetch('/dev/api/recordings' + path, { method: method || 'GET', headers: { 'x-dev-key': key } }).then(function (res) {
      if (res.ok) return res;
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 401) { sessionStorage.removeItem('devKey'); show(false); }
        throw new Error(body.error || 'Request failed (' + res.status + ')');
      });
    });
  }
  function fail(err) { $('error').textContent = err.message; }

  function audioOf(rec) {
    return Promise.all(rec.parts.map(function (part) { return call('/' + rec.id + '/' + part).then(function (r) { return r.blob(); }); }))
      .then(function (pieces) { return URL.createObjectURL(new Blob(pieces, { type: 'audio/aac' })); });
  }

  function card(rec) {
    var box = el('div', '', 'card');
    var when = new Date(rec.createdAt);
    box.appendChild(el('strong', when.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })));
    box.appendChild(el('p', 'About ' + Math.max(1, Math.round(rec.bytes / 240000)) + ' min, ' + (rec.bytes / 1e6).toFixed(1) + ' MB, ' +
      (rec.tasks ? rec.tasks + ' tasks' : 'no tasks saved'), 'muted'));
    var row = el('div', '', 'row');
    var play = el('button', 'Play', 'main'), save = el('button', 'Download'), remove = el('button', 'Delete', 'danger');
    var player = null;
    play.onclick = function () {
      play.disabled = true;
      audioOf(rec).then(function (url) {
        if (!player) { player = el('audio'); player.controls = true; box.appendChild(player); }
        player.src = url; player.play();
      }).catch(fail).then(function () { play.disabled = false; });
    };
    save.onclick = function () {
      save.disabled = true;
      audioOf(rec).then(function (url) {
        var a = el('a'); a.href = url; a.download = 'Meeting ' + when.toLocaleString('sv-SE').replace(/:/g, '-') + '.aac'; a.click();
      }).catch(fail).then(function () { save.disabled = false; });
    };
    remove.onclick = function () {
      if (!confirm('Delete this recording for good?')) return;
      call('/' + rec.id, 'DELETE').then(load).catch(fail);
    };
    row.appendChild(play); row.appendChild(save); row.appendChild(remove);
    box.appendChild(row);
    return box;
  }

  function draw() {
    var day = $('day').value;
    var shown = all.filter(function (r) { return !day || new Date(r.createdAt).toLocaleDateString('sv-SE') === day; });
    var bytes = shown.reduce(function (sum, r) { return sum + r.bytes; }, 0);
    $('total').textContent = shown.length + ' recordings, ' + (bytes / 1e6).toFixed(1) + ' MB';
    $('list').textContent = '';
    shown.forEach(function (r) { $('list').appendChild(card(r)); });
  }

  function load() {
    $('error').textContent = '';
    return call('').then(function (res) { return res.json(); }).then(function (body) {
      all = body.data; sessionStorage.setItem('devKey', key); show(true); draw();
    }).catch(fail);
  }

  $('login').onsubmit = function (e) { e.preventDefault(); key = $('key').value; $('key').value = ''; load(); };
  $('day').oninput = draw;
  $('refresh').onclick = load;
  $('out').onclick = function () { sessionStorage.removeItem('devKey'); key = ''; $('list').textContent = ''; show(false); };
  if (key) load(); else show(false);
})();
</script>
</body>
</html>`;
