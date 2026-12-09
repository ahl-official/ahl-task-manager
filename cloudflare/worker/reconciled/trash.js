let deletionsTableReady = false;

export async function ensureDeletionsTable(env) {
  if (deletionsTableReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS task_deletions (task_id TEXT PRIMARY KEY, previous_status TEXT NOT NULL, deleted_at TEXT NOT NULL, deleted_by TEXT, deleted_by_name TEXT)').run();
  await env.DB.prepare('ALTER TABLE task_deletions ADD COLUMN deleted_by TEXT').run().catch(() => null);
  await env.DB.prepare('ALTER TABLE task_deletions ADD COLUMN deleted_by_name TEXT').run().catch(() => null);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_task_deletions_deleted_at ON task_deletions (deleted_at DESC, task_id)').run();
  deletionsTableReady = true;
}

function json(data, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, data: status < 400 ? data : undefined, error: status >= 400 ? data : undefined }), {
    status, headers: { 'content-type': 'application/json' },
  });
}

export async function routeTrash(req, env, url, helpers) {
  const path = url.pathname;
  if (req.method === 'GET' && path === '/trash') {
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const fetchLimit = limit + 1;
    const rawCursor = url.searchParams.get('cursor');
    let cursor = null;
    if (rawCursor) {
      try { cursor = JSON.parse(rawCursor); } catch { return json('Invalid deleted task cursor', 400); }
      if (typeof cursor?.deletedAt !== 'string' || typeof cursor?.kind !== 'string' || typeof cursor?.id !== 'string') return json('Invalid deleted task cursor', 400);
    }
    const kind = url.searchParams.get('kind') || 'all';
    if (!['all', 'one-time', 'recurring'].includes(kind)) return json('Invalid deleted task type', 400);
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const likePattern = search ? `%${search}%` : '';
    const items = [];
    await ensureDeletionsTable(env);
    if (kind !== 'recurring') {
      try {
        const searchClause = search ? ' AND (LOWER(t.task_id) LIKE ? OR LOWER(t.description) LIKE ? OR LOWER(t.assigned_to_name) LIKE ?)' : '';
        const searchBinds = search ? [likePattern, likePattern, likePattern] : [];
        const sql = cursor
          ? `SELECT t.task_id AS id,t.description,t.assigned_to_name AS assignedToName,t.category,d.deleted_at AS deletedAt,d.previous_status AS previousStatus,COALESCE(d.deleted_by_name,'Admin') AS deletedByName FROM task_deletions d JOIN tasks_current t ON t.task_id=d.task_id WHERE t.status='Deleted' AND LOWER(COALESCE(t.category,'')) NOT IN ('daily','weekly','monthly')${searchClause} AND (d.deleted_at < ? OR (d.deleted_at = ? AND d.task_id < ?)) ORDER BY d.deleted_at DESC,d.task_id DESC LIMIT ?`
          : `SELECT t.task_id AS id,t.description,t.assigned_to_name AS assignedToName,t.category,d.deleted_at AS deletedAt,d.previous_status AS previousStatus,COALESCE(d.deleted_by_name,'Admin') AS deletedByName FROM task_deletions d JOIN tasks_current t ON t.task_id=d.task_id WHERE t.status='Deleted' AND LOWER(COALESCE(t.category,'')) NOT IN ('daily','weekly','monthly')${searchClause} ORDER BY d.deleted_at DESC,d.task_id DESC LIMIT ?`;
        const binds = cursor ? [...searchBinds, cursor.deletedAt, cursor.deletedAt, cursor.id, fetchLimit] : [...searchBinds, fetchLimit];
        const rows = await env.DB.prepare(sql).bind(...binds).all();
        for (const row of rows.results || []) items.push({ ...row, kind: 'one-time' });
      } catch (error) {
        if (!String(error?.message || error).includes('no such table')) throw error;
      }
    }
    if (kind !== 'one-time') {
      const searchClauseT = search ? " AND (LOWER(id) LIKE ? OR LOWER(COALESCE(NULLIF(description,''),title)) LIKE ? OR LOWER(assigned_to_name) LIKE ?)" : '';
      const searchBindsT = search ? [likePattern, likePattern, likePattern] : [];
      const sqlT = cursor
        ? `SELECT id,COALESCE(NULLIF(description,''),title) AS description,assigned_to_name AS assignedToName,category,json_extract(metadata_json,'$.deletedAt') AS deletedAt,COALESCE(json_extract(metadata_json,'$.deletedBy'),json_extract(metadata_json,'$.deletedByName'),'Admin') AS deletedByName FROM recurring_templates WHERE json_extract(metadata_json,'$.deleted')=1${searchClauseT} AND (json_extract(metadata_json,'$.deletedAt') < ? OR (json_extract(metadata_json,'$.deletedAt') = ? AND id < ?)) ORDER BY json_extract(metadata_json,'$.deletedAt') DESC,id DESC LIMIT ?`
        : `SELECT id,COALESCE(NULLIF(description,''),title) AS description,assigned_to_name AS assignedToName,category,json_extract(metadata_json,'$.deletedAt') AS deletedAt,COALESCE(json_extract(metadata_json,'$.deletedBy'),json_extract(metadata_json,'$.deletedByName'),'Admin') AS deletedByName FROM recurring_templates WHERE json_extract(metadata_json,'$.deleted')=1${searchClauseT} ORDER BY json_extract(metadata_json,'$.deletedAt') DESC,id DESC LIMIT ?`;
      const bindsT = cursor ? [...searchBindsT, cursor.deletedAt, cursor.deletedAt, cursor.id, fetchLimit] : [...searchBindsT, fetchLimit];
      const templates = await env.DB.prepare(sqlT).bind(...bindsT).all();
      for (const row of templates.results || []) items.push({ ...row, kind: 'recurring-whole' });

      const searchClauseP = search ? " AND (LOWER(p.id) LIKE ? OR LOWER(p.template_id) LIKE ? OR LOWER(COALESCE(NULLIF(p.description,''),p.title)) LIKE ? OR LOWER(p.assigned_to_name) LIKE ?)" : '';
      const searchBindsP = search ? [likePattern, likePattern, likePattern, likePattern] : [];
      const sqlP = cursor
        ? `SELECT p.id,p.template_id AS templateId,COALESCE(NULLIF(p.description,''),p.title) AS description,p.assigned_to_name AS assignedToName,p.category,p.due_date AS dueDate,p.deleted_at AS deletedAt,COALESCE(NULLIF(p.remark_by,''),'Admin') AS deletedByName FROM recurring_period_rows p WHERE p.is_deleted=1 AND p.deleted_at IS NOT NULL${searchClauseP} AND (p.deleted_at < ? OR (p.deleted_at = ? AND p.id < ?)) AND NOT EXISTS (SELECT 1 FROM recurring_templates t WHERE t.id=p.template_id AND json_extract(t.metadata_json,'$.deleted')=1 AND json_extract(t.metadata_json,'$.deletedAt')=p.deleted_at) ORDER BY p.deleted_at DESC,p.id DESC LIMIT ?`
        : `SELECT p.id,p.template_id AS templateId,COALESCE(NULLIF(p.description,''),p.title) AS description,p.assigned_to_name AS assignedToName,p.category,p.due_date AS dueDate,p.deleted_at AS deletedAt,COALESCE(NULLIF(p.remark_by,''),'Admin') AS deletedByName FROM recurring_period_rows p WHERE p.is_deleted=1 AND p.deleted_at IS NOT NULL${searchClauseP} AND NOT EXISTS (SELECT 1 FROM recurring_templates t WHERE t.id=p.template_id AND json_extract(t.metadata_json,'$.deleted')=1 AND json_extract(t.metadata_json,'$.deletedAt')=p.deleted_at) ORDER BY p.deleted_at DESC,p.id DESC LIMIT ?`;
      const bindsP = cursor ? [...searchBindsP, cursor.deletedAt, cursor.deletedAt, cursor.id, fetchLimit] : [...searchBindsP, fetchLimit];
      const periods = await env.DB.prepare(sqlP).bind(...bindsP).all();
      for (const row of periods.results || []) items.push({ ...row, kind: 'recurring-day' });
    }
    items.sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')) || b.kind.localeCompare(a.kind) || b.id.localeCompare(a.id));
    const page = items.slice(0, limit);
    const last = page[page.length - 1];
    return json({ items: page, hasMore: items.length > limit, nextCursor: items.length > limit && last ? JSON.stringify({ deletedAt: last.deletedAt, kind: last.kind, id: last.id }) : null });
  }

  if (req.method === 'DELETE' && /^\/tasks\/[^/]+$/.test(path)) {
    const id = decodeURIComponent(path.slice('/tasks/'.length));
    const task = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id=?').bind(id).first();
    if (!task) return json('Task not found', 404);
    if (task.status === 'Deleted') return json('Task is already deleted', 409);
    if (['Completed', 'Verified'].includes(task.status)) return json('Completed or verified tasks cannot be deleted', 409);
    const voiceupIssue = await env.DB.prepare('SELECT id, status, accepted_at FROM helpdesk_issues WHERE task_id=? LIMIT 1').bind(id).first().catch(() => null);
    if (voiceupIssue && (voiceupIssue.status !== 'accepted' || !voiceupIssue.accepted_at)) {
      return json('HelpDesk issue cannot be deleted until the original employee accepts the resolution', 409);
    }
    if (['daily', 'weekly', 'monthly'].includes(String(task.category || '').toLowerCase())) return json('Use recurring task deletion', 400);
    await ensureDeletionsTable(env);
    const deletedBy = url.searchParams.get('deletedBy') || '';
    const deletedByName = url.searchParams.get('deletedByName') || 'Admin';
    const now = new Date().toISOString();
    const result = await env.DB.batch([
      env.DB.prepare("INSERT INTO task_deletions(task_id,previous_status,deleted_at,deleted_by,deleted_by_name) VALUES (?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET previous_status=excluded.previous_status,deleted_at=excluded.deleted_at,deleted_by=excluded.deleted_by,deleted_by_name=excluded.deleted_by_name").bind(id, task.status, now, deletedBy, deletedByName),
      env.DB.prepare("UPDATE tasks_current SET status='Deleted',updated_at=? WHERE task_id=? AND status=?").bind(now, id, task.status),
      env.DB.prepare("UPDATE revisions SET status='rejected',decided_by=?,decided_by_name=?,decided_at=? WHERE task_id=? AND status='pending'").bind(deletedBy || null, deletedByName || 'System', now, id),
    ]);
    if (!Number(result[1]?.meta?.changes)) return json('Task changed; refresh and try again', 409);
    await helpers.adjustTaskCount(env, task, null);
    if (task.assigned_to) await helpers.refreshDelegationForTaskChange(env, task, null);
    return json({ taskId: id, deleted: true, permanent: false });
  }

  if (req.method === 'POST' && path === '/trash/restore') {
    const data = await req.json();
    const id = String(data.id || '');
    if (!id || id.length > 200) return json('Task ID is required', 400);
    if (data.kind === 'one-time') {
      const state = await env.DB.prepare('SELECT previous_status FROM task_deletions WHERE task_id=?').bind(id).first();
      if (!state) return json('Deleted task not found', 404);
      const now = new Date().toISOString();
      const result = await env.DB.prepare("UPDATE tasks_current SET status=?,updated_at=? WHERE task_id=? AND status='Deleted'").bind(state.previous_status, now, id).run();
      if (!Number(result.meta?.changes)) return json('Deleted task changed; refresh and try again', 409);
      const restored = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id=?').bind(id).first();
      await env.DB.prepare('DELETE FROM task_deletions WHERE task_id=?').bind(id).run();
      await helpers.adjustTaskCount(env, null, restored);
      if (restored.assigned_to) await helpers.refreshDelegationForTaskChange(env, null, restored);
      return json({ id, kind: data.kind, restored: true });
    }
    if (data.kind === 'recurring-day') {
      const row = await env.DB.prepare('SELECT * FROM recurring_period_rows WHERE id=? AND is_deleted=1').bind(id).first();
      if (!row) return json('Deleted checklist day not found', 404);
      await env.DB.prepare("UPDATE recurring_period_rows SET is_deleted=0,deleted_at=NULL,status=CASE WHEN status='Deleted' THEN 'Pending' ELSE status END,updated_at=? WHERE id=? AND is_deleted=1").bind(new Date().toISOString(), id).run();
      await helpers.refreshChecklistMisSnapshot(env, row);
      return json({ id, kind: data.kind, restored: true });
    }
    if (data.kind === 'recurring-whole') {
      const template = await env.DB.prepare('SELECT * FROM recurring_templates WHERE id=?').bind(id).first();
      if (!template) return json('Deleted recurring task not found', 404);
      const metadata = JSON.parse(template.metadata_json || '{}');
      if (!metadata.deleted || !metadata.deletedAt) return json('Recurring task is not deleted', 409);
      const deletedAt = metadata.deletedAt;
      const affected = await env.DB.prepare('SELECT assigned_to,assigned_to_name,due_date,period_key FROM recurring_period_rows WHERE template_id=? AND deleted_at=? AND (is_deleted=1 OR status=\'Deleted\') AND due_date<?').bind(id, deletedAt, new Date().toISOString().slice(0, 10)).all();
      delete metadata.deleted;
      delete metadata.deletedAt;
      delete metadata.deletedFrom;
      const wasActive = metadata.deletedPreviousActive !== false;
      delete metadata.deletedPreviousActive;
      const now = new Date().toISOString();
      const sourceBefore = await env.DB.prepare('SELECT status FROM tasks_current WHERE task_id=?').bind(id).first();
      if (sourceBefore?.status === 'Deleted') await ensureDeletionsTable(env);
      const statements = [
        env.DB.prepare('UPDATE recurring_templates SET is_active=?,metadata_json=?,updated_at=? WHERE id=?').bind(wasActive ? 1 : 0, JSON.stringify(metadata), now, id),
        env.DB.prepare("UPDATE recurring_period_rows SET is_deleted=0,deleted_at=NULL,status=CASE WHEN status='Deleted' THEN 'Pending' ELSE status END,updated_at=? WHERE template_id=? AND deleted_at=? AND (is_deleted=1 OR status='Deleted')").bind(now, id, deletedAt),
      ];
      if (sourceBefore?.status === 'Deleted') statements.push(env.DB.prepare("UPDATE tasks_current SET status=(SELECT previous_status FROM task_deletions WHERE task_id=?),updated_at=? WHERE task_id=? AND status='Deleted' AND EXISTS(SELECT 1 FROM task_deletions WHERE task_id=?)").bind(id, now, id, id));
      const result = await env.DB.batch(statements);
      const sourceTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id=?').bind(id).first();
      if (sourceTask && sourceTask.status !== 'Deleted') {
        await env.DB.prepare('DELETE FROM task_deletions WHERE task_id=?').bind(id).run();
        await helpers.adjustTaskCount(env, null, sourceTask);
      }
      helpers.invalidateTemplates();
      const seen = new Set();
      for (const row of affected.results || []) {
        const key = `${row.assigned_to || row.assigned_to_name}:${row.due_date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await helpers.refreshChecklistMisSnapshot(env, row);
      }
      return json({ id, kind: data.kind, restored: true, restoredPeriods: Number(result[1]?.meta?.changes || 0) });
    }
    return json('Invalid deleted task type', 400);
  }

  if ((req.method === 'POST' || req.method === 'DELETE') && path === '/trash/purge') {
    const days = Math.max(1, Number(url.searchParams.get('days')) || 60);
    const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 200));

    let purgedPeriodRows = 0;
    let purgedTemplates = 0;
    let purgedOneTimeTasks = 0;
    let purgedDeletions = 0;

    // 1. One-time tasks: Check task_deletions index first (reads only matching IDs, 0 writes if none)
    let oldDeletions;
    try {
      oldDeletions = await env.DB.prepare(
        "SELECT task_id FROM task_deletions WHERE deleted_at < ? AND task_id NOT IN (SELECT task_id FROM helpdesk_issues WHERE status != 'accepted' OR accepted_at IS NULL) LIMIT ?"
      ).bind(cutoffDate, limit).all();
    } catch {
      oldDeletions = await env.DB.prepare(
        'SELECT task_id FROM task_deletions WHERE deleted_at < ? LIMIT ?'
      ).bind(cutoffDate, limit).all();
    }

    const taskIds = (oldDeletions.results || []).map(r => r.task_id);
    if (taskIds.length > 0) {
      const placeholders = taskIds.map(() => '?').join(',');
      try {
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM revisions WHERE task_id IN (${placeholders})`).bind(...taskIds),
          env.DB.prepare(`DELETE FROM reminder_queue WHERE task_id IN (${placeholders})`).bind(...taskIds),
          env.DB.prepare(`DELETE FROM tasks_current WHERE status='Deleted' AND task_id IN (${placeholders})`).bind(...taskIds),
          env.DB.prepare(`DELETE FROM task_deletions WHERE task_id IN (${placeholders})`).bind(...taskIds),
        ]);
      } catch {
        // Fallback if revisions or reminder_queue aren't present
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM tasks_current WHERE status='Deleted' AND task_id IN (${placeholders})`).bind(...taskIds),
          env.DB.prepare(`DELETE FROM task_deletions WHERE task_id IN (${placeholders})`).bind(...taskIds),
        ]);
      }
      purgedOneTimeTasks = taskIds.length;
      purgedDeletions = taskIds.length;
    }

    // 2. Whole recurring templates: Check if any template deleted before cutoff
    const oldTemplates = await env.DB.prepare(
      "SELECT id FROM recurring_templates WHERE json_extract(metadata_json,'$.deleted')=1 AND json_extract(metadata_json,'$.deletedAt') < ? LIMIT ?"
    ).bind(cutoffDate, limit).all();

    const templateIds = (oldTemplates.results || []).map(r => r.id);
    if (templateIds.length > 0) {
      const placeholders = templateIds.map(() => '?').join(',');
      const pBatch = await env.DB.batch([
        env.DB.prepare(`DELETE FROM recurring_period_rows WHERE template_id IN (${placeholders})`).bind(...templateIds),
        env.DB.prepare(`DELETE FROM recurring_templates WHERE id IN (${placeholders})`).bind(...templateIds),
      ]);
      purgedPeriodRows += Number(pBatch[0]?.meta?.changes || 0);
      purgedTemplates = templateIds.length;
      helpers.invalidateTemplates();
    }

    // 3. Single checklist days: Check if any period row deleted before cutoff using index
    const oldPeriods = await env.DB.prepare(
      'SELECT id FROM recurring_period_rows WHERE is_deleted=1 AND deleted_at IS NOT NULL AND deleted_at < ? LIMIT ?'
    ).bind(cutoffDate, limit).all();

    const periodIds = (oldPeriods.results || []).map(r => r.id);
    if (periodIds.length > 0) {
      const placeholders = periodIds.map(() => '?').join(',');
      const pRes = await env.DB.prepare(`DELETE FROM recurring_period_rows WHERE id IN (${placeholders})`).bind(...periodIds).run();
      purgedPeriodRows += Number(pRes?.meta?.changes || 0);
    }

    return json({
      purged: true,
      cutoffDate,
      days,
      purgedPeriodRows,
      purgedTemplates,
      purgedOneTimeTasks,
      purgedDeletions,
      totalPurged: purgedPeriodRows + purgedTemplates + purgedOneTimeTasks,
      timestamp: new Date().toISOString(),
    });
  }

  return null;
}
