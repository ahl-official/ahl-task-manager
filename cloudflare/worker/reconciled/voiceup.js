const SOLE_HR_RESOLVER_UID = 'user-amit';
const SOLE_HR_DISPLAY_NAME = 'Amit Gade';

function json(data, status = 200) {
  return new Response(
    JSON.stringify({
      success: status < 400,
      ...(status < 400 ? { data } : { error: data }),
    }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

function assert(cond, message, status = 400) {
  if (!cond) throw Object.assign(new Error(message), { status });
}

function issueFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    reporterUid: row.reporter_uid,
    reporterName: row.reporter_name,
    taskId: row.task_id,
    hrManagerUid: row.hr_manager_uid,
    assignedHrUid: row.assigned_hr_uid || null,
    assignedHrName: row.assigned_hr_name || null,
    title: row.title,
    description: row.description,
    priority: row.priority || 'Medium',
    status: row.status,
    proposedSolution: row.proposed_solution || null,
    rejectionReason: row.rejection_reason || null,
    proposedAt: row.proposed_at || null,
    rejectedAt: row.rejected_at || null,
    acceptedAt: row.accepted_at || null,
    idempotencyKey: row.idempotency_key || null,
    waNotificationStatus: row.wa_notification_status || 'pending',
    waNotificationAttempts: Number(row.wa_notification_attempts || 0),
    waLastError: row.wa_last_error || null,
    waSentAt: row.wa_sent_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function historyFromRow(row) {
  return {
    id: row.id,
    issueId: row.issue_id,
    action: row.action,
    actorUid: row.actor_uid,
    actorName: row.actor_name,
    fromStatus: row.from_status || null,
    toStatus: row.to_status || null,
    note: row.note || null,
    createdAt: row.created_at,
  };
}

async function getSoleHrResolver(env) {
  const user = await env.DB.prepare(
    'SELECT * FROM users WHERE uid = ? AND is_active = 1 LIMIT 1',
  ).bind(SOLE_HR_RESOLVER_UID).first();
  return user || null;
}

export async function routeVoiceup(req, env, url, helpers) {
  const path = url.pathname;
  if (!path.startsWith('/voiceup/')) return null;

  try {
    if (path === '/voiceup/config' && req.method === 'GET') {
      const amit = await getSoleHrResolver(env);
      return json({
        configured: Boolean(amit),
        hrManagerUid: amit?.uid || null,
        hrManagerName: amit ? SOLE_HR_DISPLAY_NAME : null,
        soleHrRecipient: true,
      });
    }

    if (path === '/voiceup/config' && req.method === 'PUT') {
      return json(
        `VoiceUp routes all issues solely to ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID})`,
        409,
      );
    }

    if (path === '/voiceup/issues' && req.method === 'POST') {
      const d = await req.json();
      const actorUid = String(d.actorUid || '').trim();
      assert(actorUid, 'Authenticated user required', 401);
      const title = String(d.title || '').trim();
      const description = String(d.description || '').trim();
      assert(title.length >= 3 && title.length <= 200, 'Title must be 3–200 characters', 400);
      assert(description.length >= 3 && description.length <= 2000, 'Description must be 3–2000 characters', 400);
      const priority = ['High', 'Medium', 'Low'].includes(d.priority) ? d.priority : 'Medium';
      const idempotencyKey = d.idempotencyKey ? String(d.idempotencyKey).trim().slice(0, 128) : null;

      const reporter = await env.DB.prepare(
        'SELECT * FROM users WHERE uid = ? AND is_active = 1 LIMIT 1',
      ).bind(actorUid).first();
      assert(reporter, 'Reporting employee not found or inactive', 401);

      if (idempotencyKey) {
        const existingIssue = await env.DB.prepare(
          'SELECT * FROM voiceup_issues WHERE reporter_uid = ? AND idempotency_key = ? LIMIT 1',
        ).bind(reporter.uid, idempotencyKey).first();
        if (existingIssue) {
          const existingTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(existingIssue.task_id).first();
          return json({
            issue: issueFromRow(existingIssue),
            task: existingTask ? helpers.taskFromRow(existingTask) : null,
            deduplicated: true,
          }, 200);
        }
      }

      const amit = await getSoleHrResolver(env);
      assert(amit, `Sole HR recipient ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID}) not found or inactive`, 503);

      const taskId = await helpers.nextTaskId(env);
      const issueId = 'vu_' + crypto.randomUUID();
      const t0 = new Date().toISOString();
      const t1 = new Date(Date.now() + 1).toISOString();
      const istDay = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      const monthKey = istDay.slice(0, 7);
      const taskDesc = `[VoiceUp] ${title}\n${description}`;
      const hrDept = amit.department || 'HR';

      await helpers.ensureTaskCountsTable(env).catch(() => { });

      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO tasks_current (
            task_id, description, assigned_to, assigned_to_name, assigned_to_wa,
            created_by, created_by_name, handoff_uid, handoff_name, handoff_wa,
            category, priority, status, department, start_date, end_date,
            delayed_date, delay_reason, revision_status, notes,
            accepted_at, completed_at, verified_at, created_at, updated_at, day_key, month_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'One Time', ?, 'In Progress', ?, NULL, NULL, NULL, NULL, 'none', ?, ?, NULL, NULL, ?, ?, ?, ?)`,
        ).bind(
          taskId, taskDesc, amit.uid, amit.name, amit.wa_number || '',
          reporter.uid, reporter.name, reporter.uid, reporter.name, reporter.wa_number || '',
          priority, hrDept, `[VOICEUP_ISSUE:${issueId}]`, t0, t0, t0, istDay, monthKey,
        ),
        env.DB.prepare(
          `INSERT INTO voiceup_issues (
            id, reporter_uid, reporter_name, task_id, hr_manager_uid,
            assigned_hr_uid, assigned_hr_name, title, description, priority,
            status, idempotency_key, wa_notification_status, wa_notification_attempts,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'assigned', ?, 'pending', 0, ?, ?)`,
        ).bind(
          issueId, reporter.uid, reporter.name, taskId, amit.uid,
          amit.uid, SOLE_HR_DISPLAY_NAME, title, description, priority, idempotencyKey, t0, t1,
        ),
        env.DB.prepare(
          `INSERT INTO voiceup_issue_history (
            id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at
          ) VALUES (?, ?, 'CREATED', ?, ?, NULL, 'open', ?, ?)`,
        ).bind('vh_' + crypto.randomUUID(), issueId, reporter.uid, reporter.name, `Linked to ${taskId}`, t0),
        env.DB.prepare(
          `INSERT INTO voiceup_issue_history (
            id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at
          ) VALUES (?, ?, 'AUTO_ASSIGNED', ?, ?, 'open', 'assigned', ?, ?)`,
        ).bind(
          'vh_' + crypto.randomUUID(),
          issueId,
          'system',
          'VoiceUp Router',
          `Automatically assigned to ${SOLE_HR_DISPLAY_NAME} (${amit.uid})`,
          t1,
        ),
        env.DB.prepare(
          'INSERT INTO logs (id, type, task_id, uid, message, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind('log_' + crypto.randomUUID(), 'TASK_CREATED', taskId, reporter.uid, `VoiceUp issue ${issueId} created (${taskId}) and auto-assigned to ${amit.uid}`, JSON.stringify({ voiceupIssueId: issueId }), t0),
        env.DB.prepare(
          `INSERT INTO task_counts_summary (assigned_to, department, status, count)
           VALUES (?, ?, 'In Progress', 1)
           ON CONFLICT(assigned_to, department, status) DO UPDATE SET count = count + 1`,
        ).bind(amit.uid, hrDept),
      ]);

      const issueRow = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(issueId).first();
      const taskRow = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(taskId).first();
      return json({ issue: issueFromRow(issueRow), task: helpers.taskFromRow(taskRow), deduplicated: false }, 201);
    }

    const notifyClaimMatch = path.match(/^\/voiceup\/issues\/([^/]+)\/notification-(claim|result)$/);
    if (notifyClaimMatch && req.method === 'POST') {
      const id = decodeURIComponent(notifyClaimMatch[1]);
      const op = notifyClaimMatch[2];
      const d = await req.json().catch(() => ({}));
      const now = new Date().toISOString();

      if (op === 'claim') {
        const staleCutoff = new Date(Date.now() - 60_000).toISOString();
        const res = await env.DB.prepare(
          `UPDATE voiceup_issues
           SET wa_notification_status = 'sending',
               wa_notification_attempts = wa_notification_attempts + 1,
               updated_at = ?
           WHERE id = ?
             AND (
               wa_notification_status IN ('pending', 'failed')
               OR (wa_notification_status = 'sending' AND updated_at < ?)
             )`,
        ).bind(now, id, staleCutoff).run();
        const issueRow = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(id).first();
        assert(issueRow, 'Issue not found', 404);
        const taskRow = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issueRow.task_id).first();
        return json({
          claimed: Number(res?.meta?.changes || 0) > 0,
          issue: issueFromRow(issueRow),
          task: taskRow ? helpers.taskFromRow(taskRow) : null,
        });
      }

      const nextStatus = d.status === 'sent' ? 'sent' : 'failed';
      const errText = d.error ? String(d.error).slice(0, 500) : null;
      await env.DB.prepare(
        `UPDATE voiceup_issues
         SET wa_notification_status = ?,
             wa_last_error = ?,
             wa_sent_at = CASE WHEN ? = 'sent' THEN ? ELSE wa_sent_at END,
             updated_at = ?
         WHERE id = ?`,
      ).bind(nextStatus, errText, nextStatus, now, now, id).run();
      const issueRow = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(id).first();
      return json({ issue: issueFromRow(issueRow) });
    }

    if (path === '/voiceup/issues/my' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      assert(uid, 'uid required', 401);
      const rows = await env.DB.prepare(
        'SELECT * FROM voiceup_issues WHERE reporter_uid = ? ORDER BY created_at DESC LIMIT 100',
      ).bind(uid).all();
      return json((rows.results || []).map(issueFromRow));
    }

    if (path === '/voiceup/issues/assigned' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      const role = url.searchParams.get('role') || '';
      assert(uid, 'uid required', 401);
      if (role === 'admin') {
        const rows = await env.DB.prepare(
          'SELECT * FROM voiceup_issues ORDER BY created_at DESC LIMIT 200',
        ).all();
        return json((rows.results || []).map(issueFromRow));
      }
      if (uid === SOLE_HR_RESOLVER_UID) {
        const rows = await env.DB.prepare(
          'SELECT * FROM voiceup_issues WHERE assigned_hr_uid = ? ORDER BY created_at DESC LIMIT 200',
        ).bind(SOLE_HR_RESOLVER_UID).all();
        return json((rows.results || []).map(issueFromRow));
      }
      return json('Forbidden', 403);
    }

    const detailMatch = path.match(/^\/voiceup\/issues\/([^/]+)$/);
    if (detailMatch && req.method === 'GET') {
      const id = decodeURIComponent(detailMatch[1]);
      const uid = url.searchParams.get('uid') || '';
      const role = url.searchParams.get('role') || '';
      const row = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(id).first();
      assert(row, 'Issue not found', 404);
      const canAccess = role === 'admin'
        || row.reporter_uid === uid
        || row.assigned_hr_uid === uid;
      assert(canAccess, 'Forbidden', 403);
      const historyRows = await env.DB.prepare(
        'SELECT * FROM voiceup_issue_history WHERE issue_id = ? ORDER BY created_at ASC',
      ).bind(id).all();
      const taskRow = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(row.task_id).first();
      return json({
        issue: issueFromRow(row),
        history: (historyRows.results || []).map(historyFromRow),
        task: taskRow ? helpers.taskFromRow(taskRow) : null,
      });
    }

    const actionMatch = path.match(/^\/voiceup\/issues\/([^/]+)\/(assign|solution|accept|reject)$/);
    if (actionMatch && req.method === 'POST') {
      const id = decodeURIComponent(actionMatch[1]);
      const action = actionMatch[2];
      const d = await req.json();
      const actorUid = String(d.actorUid || '').trim();
      const actorName = String(d.actorName || '').trim() || actorUid;
      assert(actorUid, 'Unauthorized', 401);

      const issue = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(id).first();
      assert(issue, 'Issue not found', 404);
      const task = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
      assert(task, 'Linked task not found', 404);

      const now = new Date().toISOString();

      if (action === 'assign') {
        return json(
          `VoiceUp issues are automatically assigned solely to ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID}) and cannot be reassigned`,
          403,
        );
      }

      if (action === 'solution') {
        assert(
          actorUid === SOLE_HR_RESOLVER_UID && issue.assigned_hr_uid === SOLE_HR_RESOLVER_UID,
          `Only ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID}) can propose a resolution`,
          403,
        );
        assert(['assigned', 'rejected'].includes(issue.status), 'Resolution can only be proposed for assigned or rejected issues', 409);
        const solution = String(d.solution || '').trim();
        assert(solution.length >= 3 && solution.length <= 2000, 'Proposed solution must be 3–2000 characters', 400);

        await env.DB.batch([
          env.DB.prepare(
            `UPDATE voiceup_issues
             SET status = 'solution_proposed', proposed_solution = ?, proposed_at = ?, updated_at = ?
             WHERE id = ? AND status = ?`,
          ).bind(solution, now, now, issue.id, issue.status),
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'Completed', completed_at = COALESCE(completed_at, ?), updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, now, issue.task_id),
          env.DB.prepare(
            `INSERT INTO voiceup_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
             VALUES (?, ?, 'SOLUTION_PROPOSED', ?, ?, ?, 'solution_proposed', ?, ?)`,
          ).bind('vh_' + crypto.randomUUID(), issue.id, actorUid, actorName, issue.status, solution, now),
        ]);
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
        const updatedIssue = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(issue.id).first();
        return json({ issue: issueFromRow(updatedIssue), task: helpers.taskFromRow(updatedTask) });
      }

      if (action === 'accept') {
        assert(issue.reporter_uid === actorUid, 'Only the original reporting employee can accept the resolution', 403);
        assert(issue.status === 'solution_proposed', 'Resolution must be proposed before acceptance', 409);

        await env.DB.batch([
          env.DB.prepare(
            `UPDATE voiceup_issues
             SET status = 'accepted', accepted_at = ?, updated_at = ?
             WHERE id = ? AND status = 'solution_proposed'`,
          ).bind(now, now, issue.id),
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'Verified', verified_at = ?, updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, now, issue.task_id),
          env.DB.prepare(
            `INSERT INTO voiceup_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
             VALUES (?, ?, 'ACCEPTED', ?, ?, 'solution_proposed', 'accepted', ?, ?)`,
          ).bind('vh_' + crypto.randomUUID(), issue.id, actorUid, actorName, String(d.note || 'Accepted by reporter').trim(), now),
        ]);
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
        const updatedIssue = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(issue.id).first();
        return json({ issue: issueFromRow(updatedIssue), task: helpers.taskFromRow(updatedTask) });
      }

      if (action === 'reject') {
        assert(issue.reporter_uid === actorUid, 'Only the original reporting employee can reject the resolution', 403);
        assert(issue.status === 'solution_proposed', 'Resolution must be proposed before rejection', 409);
        const reason = String(d.reason || '').trim();
        assert(reason.length >= 3 && reason.length <= 1000, 'Rejection reason must be 3–1000 characters', 400);

        await env.DB.batch([
          env.DB.prepare(
            `UPDATE voiceup_issues
             SET status = 'rejected', rejection_reason = ?, rejected_at = ?, updated_at = ?
             WHERE id = ? AND status = 'solution_proposed'`,
          ).bind(reason, now, now, issue.id),
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'In Progress', completed_at = NULL, verified_at = NULL, updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, issue.task_id),
          env.DB.prepare(
            `INSERT INTO voiceup_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
             VALUES (?, ?, 'REJECTED', ?, ?, 'solution_proposed', 'rejected', ?, ?)`,
          ).bind('vh_' + crypto.randomUUID(), issue.id, actorUid, actorName, reason, now),
        ]);
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
        const updatedIssue = await env.DB.prepare('SELECT * FROM voiceup_issues WHERE id = ?').bind(issue.id).first();
        return json({ issue: issueFromRow(updatedIssue), task: helpers.taskFromRow(updatedTask) });
      }
    }

    return json('Not found', 404);
  } catch (error) {
    return json(error.message || 'VoiceUp operation failed', error.status || 500);
  }
}
