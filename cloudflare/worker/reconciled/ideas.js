// Idea List: captured from WhatsApp group "/idea" messages, surfaced in its own admin/portal tab.
// Deliberately its own tables (ideas, idea_settings, idea_counters) — never touches
// tasks_current or recurring_* so it can't pollute MIS/score counts.
//
// An idea can name several people (several @mentions) — each gets their own entry in
// `people_json` with their own department, so every tagged person's department sees it.
// Each person's task is created independently ("one by one"): `taskCreated`/`linkedTaskId`
// live per-person, not on the idea as a whole.
const json = (data, init = {}) => new Response(JSON.stringify(data), { ...init, headers: { 'content-type': 'application/json; charset=utf-8', ...(init.headers || {}) } });
const nowIso = () => new Date().toISOString();

let ideasTablesReady = false;
async function ensureIdeasTables(env) {
  if (ideasTablesReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    wa_message_id TEXT UNIQUE,
    group_id TEXT,
    content TEXT NOT NULL,
    media_url TEXT,
    people_json TEXT NOT NULL DEFAULT '[]',
    created_by_wa TEXT,
    created_by_name TEXT,
    status TEXT NOT NULL DEFAULT 'Open',
    dead_remark TEXT,
    dead_requested_by TEXT,
    dead_decided_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_ideas_status_created ON ideas(status, created_at DESC)`).run().catch(() => null);
  // Added after the initial table existed — ALTER throws "duplicate column" on a table
  // that already has it, which is exactly what we want to swallow here.
  await env.DB.prepare(`ALTER TABLE ideas ADD COLUMN media_mimetype TEXT`).run().catch(() => null);

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS idea_settings (
    id TEXT PRIMARY KEY,
    allowed_group_ids_json TEXT NOT NULL DEFAULT '[]',
    waha_session TEXT NOT NULL DEFAULT 'processC',
    enabled INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    updated_by TEXT
  )`).run();
  await env.DB.prepare(`INSERT OR IGNORE INTO idea_settings (id, allowed_group_ids_json, waha_session, enabled, updated_at) VALUES ('default', '[]', 'processC', 0, ?)`).bind(nowIso()).run();

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS idea_counters (id TEXT PRIMARY KEY, current_value INTEGER NOT NULL)`).run();
  await env.DB.prepare(`INSERT OR IGNORE INTO idea_counters (id, current_value) VALUES ('ideas', 1000)`).run();

  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS idea_remarks (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL,
    author_uid TEXT,
    author_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_idea_remarks_idea ON idea_remarks(idea_id, created_at)`).run().catch(() => null);
  ideasTablesReady = true;
}

let remarkCounterReady = false;
async function nextRemarkId(env) {
  if (!remarkCounterReady) {
    await env.DB.prepare(`INSERT OR IGNORE INTO idea_counters (id, current_value) VALUES ('idea_remarks', 0)`).run();
    remarkCounterReady = true;
  }
  const row = await env.DB.prepare(`UPDATE idea_counters SET current_value = current_value + 1 WHERE id = 'idea_remarks' RETURNING current_value`).first();
  return `remark_${row.current_value}`;
}

async function nextIdeaId(env) {
  const row = await env.DB.prepare(`UPDATE idea_counters SET current_value = current_value + 1 WHERE id = 'ideas' RETURNING current_value`).first();
  return `IDEA-${row.current_value}`;
}

function normalizePerson(p) {
  return {
    uid: p.uid || null,
    name: p.name || null,
    wa: p.wa || null,
    note: p.note || null,
    department: p.department || 'Unassigned',
    taskCreated: Boolean(p.taskCreated),
    linkedTaskId: p.linkedTaskId || null,
  };
}

function ideaFromRow(row) {
  let people = [];
  try { people = JSON.parse(row.people_json || '[]'); } catch { people = []; }
  return {
    id: row.id,
    waMessageId: row.wa_message_id,
    groupId: row.group_id,
    content: row.content,
    mediaUrl: row.media_url,
    mediaMimetype: row.media_mimetype,
    people,
    createdByWa: row.created_by_wa,
    createdByName: row.created_by_name,
    status: row.status,
    deadRemark: row.dead_remark,
    deadRequestedBy: row.dead_requested_by,
    deadDecidedBy: row.dead_decided_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    remarksCount: Number(row.remarks_count || 0),
  };
}

function remarkFromRow(row) {
  return {
    id: row.id,
    ideaId: row.idea_id,
    authorUid: row.author_uid,
    authorName: row.author_name,
    text: row.text,
    createdAt: row.created_at,
  };
}

const REMARKS_COUNT_SELECT = `(SELECT COUNT(*) FROM idea_remarks WHERE idea_remarks.idea_id = ideas.id) AS remarks_count`;

export async function routeIdeas(req, env, url) {
  const path = url.pathname;
  try {
    if (path === '/idea-settings' && req.method === 'GET') {
      await ensureIdeasTables(env);
      const row = await env.DB.prepare(`SELECT * FROM idea_settings WHERE id = 'default'`).first();
      return json({
        success: true,
        data: {
          allowedGroupIds: JSON.parse(row.allowed_group_ids_json || '[]'),
          wahaSession: row.waha_session,
          enabled: !!row.enabled,
          updatedAt: row.updated_at,
          updatedBy: row.updated_by,
        },
      });
    }

    if (path === '/idea-settings' && req.method === 'PUT') {
      await ensureIdeasTables(env);
      const d = await req.json();
      const allowedGroupIds = Array.isArray(d.allowedGroupIds) ? d.allowedGroupIds.map(String) : [];
      const wahaSession = String(d.wahaSession || 'processC');
      const enabled = d.enabled ? 1 : 0;
      await env.DB.prepare(`UPDATE idea_settings SET allowed_group_ids_json = ?, waha_session = ?, enabled = ?, updated_at = ?, updated_by = ? WHERE id = 'default'`)
        .bind(JSON.stringify(allowedGroupIds), wahaSession, enabled, nowIso(), d.updatedBy || null).run();
      return json({ success: true });
    }

    if (path === '/ideas' && req.method === 'POST') {
      await ensureIdeasTables(env);
      const d = await req.json();
      if (!d.waMessageId || !d.content) return json({ success: false, error: 'waMessageId and content are required' }, { status: 400 });
      const existing = await env.DB.prepare(`SELECT id FROM ideas WHERE wa_message_id = ?`).bind(d.waMessageId).first();
      if (existing) return json({ success: true, data: { id: existing.id, duplicate: true } });
      const id = await nextIdeaId(env);
      const now = nowIso();
      const people = Array.isArray(d.people) ? d.people.map(normalizePerson) : [];
      await env.DB.prepare(`INSERT INTO ideas (
          id, wa_message_id, group_id, content, media_url, media_mimetype, people_json,
          created_by_wa, created_by_name, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?)`)
        .bind(
          id, d.waMessageId, d.groupId || null, d.content, d.mediaUrl || null, d.mediaMimetype || null, JSON.stringify(people),
          d.createdByWa || null, d.createdByName || null, now, now,
        ).run();
      return json({ success: true, data: { id } }, { status: 201 });
    }

    if (path === '/ideas' && req.method === 'GET') {
      await ensureIdeasTables(env);
      const status = url.searchParams.get('status');
      const cursor = url.searchParams.get('cursor'); // "<createdAtIso>|<id>" — strictly older than this
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 200);
      const clauses = [], binds = [];
      if (status) { clauses.push('status = ?'); binds.push(status); }
      if (cursor) {
        const sep = cursor.lastIndexOf('|');
        if (sep > 0) {
          const cCreatedAt = cursor.slice(0, sep), cId = cursor.slice(sep + 1);
          clauses.push('(created_at < ? OR (created_at = ? AND id < ?))');
          binds.push(cCreatedAt, cCreatedAt, cId);
        }
      }
      const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
      const result = await env.DB.prepare(`SELECT *, ${REMARKS_COUNT_SELECT} FROM ideas ${where} ORDER BY created_at DESC, id DESC LIMIT ?`).bind(...binds, limit + 1).all();
      const rows = result.results || [];
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];
      // Department scoping happens in the Next.js API layer (volumes here are small
      // enough that filtering a parsed people[] array isn't worth a JSON1 query).
      return json({ success: true, data: { items: page.map(ideaFromRow), hasMore, nextCursor: hasMore && last ? `${last.created_at}|${last.id}` : null } });
    }

    const single = path.match(/^\/ideas\/([^/]+)$/);
    if (single && req.method === 'GET') {
      await ensureIdeasTables(env);
      const row = await env.DB.prepare(`SELECT *, ${REMARKS_COUNT_SELECT} FROM ideas WHERE id = ?`).bind(decodeURIComponent(single[1])).first();
      if (!row) return json({ success: false, error: 'Not found' }, { status: 404 });
      return json({ success: true, data: ideaFromRow(row) });
    }

    const remarks = path.match(/^\/ideas\/([^/]+)\/remarks$/);
    if (remarks && req.method === 'GET') {
      await ensureIdeasTables(env);
      const ideaId = decodeURIComponent(remarks[1]);
      const result = await env.DB.prepare(`SELECT * FROM idea_remarks WHERE idea_id = ? ORDER BY created_at ASC`).bind(ideaId).all();
      return json({ success: true, data: (result.results || []).map(remarkFromRow) });
    }

    if (remarks && req.method === 'POST') {
      await ensureIdeasTables(env);
      const ideaId = decodeURIComponent(remarks[1]);
      const idea = await env.DB.prepare(`SELECT id FROM ideas WHERE id = ?`).bind(ideaId).first();
      if (!idea) return json({ success: false, error: 'Idea not found' }, { status: 404 });
      const d = await req.json();
      const text = String(d.text || '').trim();
      if (!text || text.length > 2000) return json({ success: false, error: 'Remark text is required (up to 2000 characters)' }, { status: 400 });
      const authorName = String(d.authorName || '').trim();
      if (!authorName) return json({ success: false, error: 'authorName is required' }, { status: 400 });
      const id = await nextRemarkId(env);
      const now = nowIso();
      await env.DB.prepare(`INSERT INTO idea_remarks (id, idea_id, author_uid, author_name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(id, ideaId, d.authorUid || null, authorName, text, now).run();
      return json({ success: true, data: { id, ideaId, authorUid: d.authorUid || null, authorName, text, createdAt: now } }, { status: 201 });
    }

    if (single && req.method === 'PATCH') {
      await ensureIdeasTables(env);
      const id = decodeURIComponent(single[1]);
      const row = await env.DB.prepare(`SELECT * FROM ideas WHERE id = ?`).bind(id).first();
      if (!row) return json({ success: false, error: 'Not found' }, { status: 404 });
      const d = await req.json();
      const now = nowIso();
      let people = [];
      try { people = JSON.parse(row.people_json || '[]'); } catch { people = []; }
      const anyTaskCreated = people.some(p => p.taskCreated);

      if (d.action === 'edit') {
        await env.DB.prepare(`UPDATE ideas SET content = ?, updated_at = ? WHERE id = ?`)
          .bind(d.content != null ? String(d.content) : row.content, now, id).run();
        return json({ success: true });
      }

      if (d.action === 'assign') {
        // Replaces the whole tagged-people list (reassignment/editing who's on this idea).
        const newPeople = Array.isArray(d.people) ? d.people.map(normalizePerson) : [];
        const key = person => person.uid || person.wa || null;
        for (const oldPerson of people.filter(person => person.taskCreated)) {
          const existingIndex = newPeople.findIndex(person => key(person) && key(person) === key(oldPerson));
          if (existingIndex < 0) return json({ success: false, error: 'A person with a linked task cannot be removed' }, { status: 409 });
          newPeople[existingIndex].taskCreated = true;
          newPeople[existingIndex].linkedTaskId = oldPerson.linkedTaskId || null;
        }
        await env.DB.prepare(`UPDATE ideas SET people_json = ?, updated_at = ? WHERE id = ?`)
          .bind(JSON.stringify(newPeople), now, id).run();
        return json({ success: true });
      }

      if (d.action === 'request_dead') {
        if (row.status !== 'Open') return json({ success: false, error: 'Only open ideas can request Dead approval' }, { status: 409 });
        if (anyTaskCreated) return json({ success: false, error: 'A task has already been created from this idea' }, { status: 409 });
        if (!d.remark) return json({ success: false, error: 'A remark is required' }, { status: 400 });
        const request = await env.DB.prepare(`UPDATE ideas SET status = 'Dead Requested', dead_remark = ?, dead_requested_by = ?, updated_at = ? WHERE id = ? AND status = 'Open' AND people_json = ?`)
          .bind(String(d.remark), d.requestedBy || null, now, id, row.people_json).run();
        if (!request.meta?.changes) return json({ success: false, error: 'Idea changed; refresh before requesting Dead approval' }, { status: 409 });
        return json({ success: true });
      }

      if (d.action === 'create_task_for_person') {
        if (['Dead Requested', 'Dead'].includes(row.status)) return json({ success: false, error: 'Cannot create a task from a dead idea' }, { status: 409 });
        if (!d.taskId) return json({ success: false, error: 'taskId is required' }, { status: 400 });
        const idx = Number.isInteger(d.personIndex) ? d.personIndex : people.findIndex(p => p.uid && p.uid === d.personUid);
        if (idx < 0 || idx >= people.length) return json({ success: false, error: 'Unknown person on this idea' }, { status: 400 });
        if (people[idx].taskCreated) return json({ success: false, error: 'A task was already created for this person' }, { status: 409 });
        const updated = [...people];
        updated[idx] = { ...updated[idx], taskCreated: true, linkedTaskId: String(d.taskId) };
        const result = await env.DB.prepare(`UPDATE ideas SET people_json = ?, updated_at = ? WHERE id = ? AND people_json = ?`)
          .bind(JSON.stringify(updated), now, id, row.people_json).run();
        if (!result.meta?.changes) return json({ success: false, error: 'Idea changed; refresh and try again' }, { status: 409 });
        return json({ success: true });
      }

      if (d.action === 'decide_dead') {
        if (row.status !== 'Dead Requested') return json({ success: false, error: 'No pending dead request on this idea' }, { status: 409 });
        const approved = d.decision === 'approve';
        const decision = await env.DB.prepare(`UPDATE ideas SET status = ?, dead_decided_by = ?, updated_at = ? WHERE id = ? AND status = 'Dead Requested'`)
          .bind(approved ? 'Dead' : 'Open', d.decidedBy || null, now, id).run();
        if (!decision.meta?.changes) return json({ success: false, error: 'Dead request was already decided' }, { status: 409 });
        return json({ success: true });
      }

      if (d.action === 'revive') {
        if (row.status !== 'Dead') return json({ success: false, error: 'Only a Dead idea can be revived' }, { status: 409 });
        const revive = await env.DB.prepare(`UPDATE ideas SET status = 'Open', dead_remark = NULL, dead_requested_by = NULL, dead_decided_by = NULL, updated_at = ? WHERE id = ? AND status = 'Dead'`)
          .bind(now, id).run();
        if (!revive.meta?.changes) return json({ success: false, error: 'Idea changed; refresh and try again' }, { status: 409 });
        return json({ success: true });
      }

      return json({ success: false, error: 'Unknown action' }, { status: 400 });
    }

    return null;
  } catch (err) {
    return json({ success: false, error: String(err?.message || err) }, { status: 500 });
  }
}
