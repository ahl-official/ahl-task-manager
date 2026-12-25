// Voice draft tasks: tasks pulled out of a recording, waiting for the recorder to
// review them. Its own table, never tasks_current, so a draft can't notify anyone or
// affect scores/MIS until it is approved through the normal task-creation route.
const json = (data, init = {}) => new Response(JSON.stringify(data), { ...init, headers: { 'content-type': 'application/json; charset=utf-8', ...(init.headers || {}) } });
const nowIso = () => new Date().toISOString();

// request field -> column, for the fields a reviewer may edit
const EDITABLE = {
  description: 'description',
  assigneeUid: 'assignee_uid',
  checkerUid: 'checker_uid',
  priority: 'priority',
  category: 'category',
  dueDate: 'due_date',
  notes: 'notes',
};

// Allowed status moves. 'creating' is the claim taken just before a task is created,
// so two taps (or two devices) can't turn one draft into two tasks.
const TRANSITIONS = {
  draft: ['creating', 'discarded'],
  creating: ['created', 'draft'],
};

let tableReady = false;
async function ensureDraftsTable(env) {
  if (tableReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS voice_drafts (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    description TEXT NOT NULL,
    assignee_uid TEXT,
    spoken_assignee TEXT,
    checker_uid TEXT,
    priority TEXT NOT NULL,
    category TEXT NOT NULL,
    due_date TEXT,
    notes TEXT,
    transcript TEXT,
    task_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_voice_drafts_owner ON voice_drafts(created_by, status, created_at DESC)`).run();
  tableReady = true;
}

function draftFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    batchId: row.batch_id,
    status: row.status,
    description: row.description,
    assigneeUid: row.assignee_uid || '',
    spokenAssignee: row.spoken_assignee || '',
    checkerUid: row.checker_uid || '',
    priority: row.priority,
    category: row.category,
    dueDate: row.due_date || '',
    notes: row.notes || '',
    transcript: row.transcript || '',
    taskId: row.task_id || '',
    createdAt: row.created_at,
  };
}

export async function routeDrafts(req, env, url) {
  if (url.pathname !== '/drafts' && !url.pathname.startsWith('/drafts/')) return null;
  await ensureDraftsTable(env);

  if (url.pathname === '/drafts' && req.method === 'GET') {
    const createdBy = url.searchParams.get('createdBy');
    if (!createdBy) return json({ success: false, error: 'createdBy is required' }, { status: 400 });
    const rows = await env.DB.prepare(
      `SELECT * FROM voice_drafts WHERE created_by = ? AND status IN ('draft','creating') ORDER BY created_at DESC, position ASC LIMIT 200`,
    ).bind(createdBy).all();
    return json({ success: true, data: (rows.results || []).map(draftFromRow) });
  }

  if (url.pathname === '/drafts' && req.method === 'POST') {
    const data = await req.json().catch(() => ({}));
    if (!data.createdBy || !data.batchId || !Array.isArray(data.drafts) || data.drafts.length === 0 || data.drafts.length > 50) {
      return json({ success: false, error: 'createdBy, batchId and 1-50 drafts are required' }, { status: 400 });
    }
    const now = nowIso();
    await env.DB.batch(data.drafts.map((draft, position) => env.DB.prepare(
      `INSERT INTO voice_drafts (id, batch_id, position, created_by, status, description, assignee_uid, spoken_assignee, checker_uid, priority, category, due_date, notes, transcript, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      `${data.batchId}-${position + 1}`, data.batchId, position, data.createdBy,
      String(draft.description || ''), draft.assigneeUid || null, draft.spokenAssignee || null, draft.checkerUid || null,
      draft.priority || 'Medium', draft.category || 'One Time', draft.dueDate || null, draft.notes || null,
      data.transcript || null, now, now,
    )));
    return json({ success: true, data: { count: data.drafts.length } }, { status: 201 });
  }

  if (req.method === 'PATCH') {
    const id = decodeURIComponent(url.pathname.slice('/drafts/'.length));
    const data = await req.json().catch(() => ({}));
    if (!data.createdBy) return json({ success: false, error: 'createdBy is required' }, { status: 400 });
    const row = await env.DB.prepare('SELECT * FROM voice_drafts WHERE id = ? AND created_by = ?').bind(id, data.createdBy).first();
    if (!row) return json({ success: false, error: 'Draft not found' }, { status: 404 });

    const sets = [];
    const values = [];
    if (data.status !== undefined) {
      if (!(TRANSITIONS[row.status] || []).includes(data.status)) {
        return json({ success: false, error: `This draft is already ${row.status}` }, { status: 409 });
      }
      sets.push('status = ?');
      values.push(data.status);
      if (data.taskId) { sets.push('task_id = ?'); values.push(String(data.taskId)); }
    } else if (row.status !== 'draft') {
      return json({ success: false, error: `This draft is already ${row.status}` }, { status: 409 });
    }
    for (const [field, column] of Object.entries(EDITABLE)) {
      if (data[field] === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(data[field] === '' && !['description', 'priority', 'category'].includes(field) ? null : String(data[field]));
    }
    if (sets.length === 0) return json({ success: false, error: 'Nothing to update' }, { status: 400 });

    // "AND status = ?" makes the move atomic: a second claim changes zero rows.
    const result = await env.DB.prepare(`UPDATE voice_drafts SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND status = ?`)
      .bind(...values, nowIso(), id, row.status).run();
    if (!result.meta?.changes) return json({ success: false, error: 'This draft was just changed elsewhere' }, { status: 409 });
    return json({ success: true, data: { id } });
  }

  return null;
}
