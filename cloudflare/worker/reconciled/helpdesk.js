const SOLE_HR_RESOLVER_UID = 'user-amit';
const SOLE_HR_DISPLAY_NAME = 'Amit Gade';
const PRIORITY_SLA_HOURS = {
  'Very High': 2,
  High: 9,
  Medium: 24,
  Low: 48,
};

function normalizePriority(raw) {
  const val = String(raw || '').trim();
  return Object.prototype.hasOwnProperty.call(PRIORITY_SLA_HOURS, val) ? val : 'Medium';
}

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

function computeSlaFields(row, nowMs = Date.now()) {
  const priority = normalizePriority(row.priority);
  const slaHours = Number(row.sla_hours || PRIORITY_SLA_HOURS[priority] || 24);
  const totalSeconds = slaHours * 3600;
  const pausedSeconds = Math.max(0, Number(row.sla_paused_seconds || 0));
  const originalDeadline = row.resolution_deadline || (row.created_at
    ? new Date(Date.parse(row.created_at) + totalSeconds * 1000).toISOString()
    : null);
  const effectiveDeadline = originalDeadline
    ? new Date(Date.parse(originalDeadline) + pausedSeconds * 1000).toISOString()
    : null;

  let timerState = 'running';
  let remainingSeconds = row.sla_remaining_seconds != null ? Number(row.sla_remaining_seconds) : null;

  if (row.status === 'resolved' || row.status === 'accepted') {
    timerState = 'resolved';
  } else if (row.status === 'deleted') {
    timerState = 'deleted';
  } else if (row.sla_timer_state === 'paused' || row.status === 'solution_proposed') {
    timerState = 'paused';
    if (remainingSeconds == null && effectiveDeadline) {
      const refMs = row.sla_paused_at ? Date.parse(row.sla_paused_at) : nowMs;
      remainingSeconds = Math.floor((Date.parse(effectiveDeadline) - refMs) / 1000);
    }
  } else if (effectiveDeadline) {
    remainingSeconds = Math.floor((Date.parse(effectiveDeadline) - nowMs) / 1000);
    timerState = remainingSeconds < 0 ? 'overdue' : 'running';
  }

  return {
    slaHours,
    originalDeadline,
    effectiveDeadline,
    slaRemainingSeconds: remainingSeconds,
    slaPausedSeconds: pausedSeconds,
    slaTimerState: timerState,
    slaPausedAt: row.sla_paused_at || null,
    slaResumedAt: row.sla_resumed_at || null,
  };
}

function issueFromRow(row) {
  if (!row) return null;
  const sla = computeSlaFields(row);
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
    slaHours: sla.slaHours,
    resolutionDeadline: sla.originalDeadline,
    effectiveDeadline: sla.effectiveDeadline,
    slaRemainingSeconds: sla.slaRemainingSeconds,
    slaPausedSeconds: sla.slaPausedSeconds,
    slaTimerState: sla.slaTimerState,
    slaPausedAt: sla.slaPausedAt,
    slaResumedAt: sla.slaResumedAt,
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
    pushIssueCreatedStatus: row.push_issue_created_status || 'pending',
    pushSolutionStatus: row.push_solution_status || 'idle',
    pushRejectedStatus: row.push_rejected_status || 'idle',
    pushAcceptedStatus: row.push_accepted_status || 'idle',
    deletedAt: row.deleted_at || null,
    deletedBy: row.deleted_by || null,
    slaPenaltyWarning:
      row.status === 'resolved' || row.status === 'accepted' || row.status === 'deleted'
        ? null
        : `If not completed within the SLA deadline, a ${HR_PENALTY_POINTS_PER_ISSUE}-point score penalty will be applied (max ${HR_PENALTY_MONTHLY_CAP} pts/month).`,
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

async function getActiveActor(env, uid) {
  const normalizedUid = String(uid || '').trim();
  if (!normalizedUid) return null;
  const user = await env.DB.prepare(
    'SELECT uid, name, role, department, is_active FROM users WHERE uid = ? AND is_active = 1 LIMIT 1',
  ).bind(normalizedUid).first();
  return user || null;
}

function isVoiceupAdmin(actor) {
  return String(actor?.role || '').toLowerCase() === 'admin';
}

const HR_PENALTY_POINTS_PER_ISSUE = 3;
const HR_PENALTY_MONTHLY_CAP = 20;
const HR_PENALTY_ACTIVATION_KEY = 'helpdesk_hr_penalty_activated_at';

export function isEligibleHrForPenalty(user) {
  if (!user || user.is_active === 0 || user.is_active === false) return false;
  if (String(user.role || '').toLowerCase() === 'admin') return false;
  return user.uid === SOLE_HR_RESOLVER_UID || String(user.department || '').trim().toLowerCase() === 'hr';
}

export async function evaluateHrSlaPenalties(env, nowMs = Date.now()) {
  const setting = await env.DB.prepare(
    'SELECT value FROM app_settings WHERE key = ? LIMIT 1',
  ).bind(HR_PENALTY_ACTIVATION_KEY).first().catch(() => null);
  const activatedAt = setting?.value ? String(setting.value).trim() : '';
  if (!activatedAt) {
    return { evaluated: 0, applied: 0, skippedNoActivation: true };
  }
  const activatedMs = Date.parse(activatedAt);
  if (Number.isNaN(activatedMs)) {
    return { evaluated: 0, applied: 0, skippedNoActivation: true };
  }

  const rowsRes = await env.DB.prepare(
    `SELECT * FROM helpdesk_issues
     WHERE status NOT IN ('resolved', 'accepted', 'deleted')
       AND sla_timer_state NOT IN ('paused', 'resolved', 'deleted')
       AND created_at >= ?`,
  ).bind(activatedAt).all();

  const rows = rowsRes.results || [];
  let applied = 0;
  const nowIso = new Date(nowMs).toISOString();

  for (const issue of rows) {
    const sla = computeSlaFields(issue, nowMs);
    if (sla.slaTimerState !== 'overdue') continue;
    if (Date.parse(issue.created_at) < activatedMs) continue;

    const hrUid = issue.assigned_hr_uid || issue.hr_manager_uid || SOLE_HR_RESOLVER_UID;
    const hrUser = await getActiveActor(env, hrUid);
    if (!isEligibleHrForPenalty(hrUser)) continue;

    const existing = await env.DB.prepare(
      'SELECT id FROM helpdesk_hr_sla_penalties WHERE issue_id = ? LIMIT 1',
    ).bind(issue.id).first();
    if (existing) continue;

    const expiredAt = sla.effectiveDeadline || nowIso;
    const monthKey = String(expiredAt).slice(0, 7);
    const sumRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(penalty_points), 0) AS total_points FROM helpdesk_hr_sla_penalties WHERE hr_uid = ? AND month_key = ? AND status = 'applied'",
    ).bind(hrUser.uid, monthKey).first();
    const currentPoints = Number(sumRow?.total_points || 0);
    const remainingCap = Math.max(0, HR_PENALTY_MONTHLY_CAP - currentPoints);
    const penaltyPoints = Math.min(HR_PENALTY_POINTS_PER_ISSUE, remainingCap);
    const penaltyStatus = penaltyPoints > 0 ? 'applied' : 'capped';
    const reason = penaltyPoints > 0
      ? `Help Desk SLA expired (${penaltyPoints}-point HR deduction)`
      : `Help Desk SLA expired (monthly ${HR_PENALTY_MONTHLY_CAP}-point cap reached)`;

    const ins = await env.DB.prepare(
      `INSERT OR IGNORE INTO helpdesk_hr_sla_penalties (
        id, issue_id, hr_uid, hr_name, original_deadline, effective_deadline,
        expired_at, penalty_points, month_key, reason, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      'pen_' + crypto.randomUUID(),
      issue.id,
      hrUser.uid,
      hrUser.name || SOLE_HR_DISPLAY_NAME,
      sla.originalDeadline || expiredAt,
      sla.effectiveDeadline || expiredAt,
      expiredAt,
      penaltyPoints,
      monthKey,
      reason,
      penaltyStatus,
      nowIso,
    ).run();

    if (Number(ins?.meta?.changes || 0) > 0 && penaltyPoints > 0) {
      applied++;
    }
  }

  return { evaluated: rows.length, applied };
}

export async function getHrPenaltySummaryMap(env, monthKey) {
  const targetMonth = String(monthKey || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const rowsRes = await env.DB.prepare(
    `SELECT p.*, i.title AS issue_title, i.priority AS issue_priority, i.task_id AS task_id
     FROM helpdesk_hr_sla_penalties p
     LEFT JOIN helpdesk_issues i ON i.id = p.issue_id
     WHERE p.month_key = ?
     ORDER BY p.created_at DESC`,
  ).bind(targetMonth).all();

  const map = new Map();
  for (const row of rowsRes.results || []) {
    const entry = map.get(row.hr_uid) || {
      hrUid: row.hr_uid,
      hrName: row.hr_name,
      monthKey: targetMonth,
      overdueCount: 0,
      penaltyPoints: 0,
      penalties: [],
    };
    entry.overdueCount += 1;
    if (row.status === 'applied') {
      entry.penaltyPoints = Math.min(HR_PENALTY_MONTHLY_CAP, entry.penaltyPoints + Number(row.penalty_points || 0));
    }
    entry.penalties.push({
      id: row.id,
      issueId: row.issue_id,
      issueTitle: row.issue_title || '',
      issuePriority: row.issue_priority || '',
      taskId: row.task_id || '',
      hrUid: row.hr_uid,
      hrName: row.hr_name,
      originalDeadline: row.original_deadline,
      effectiveDeadline: row.effective_deadline,
      expiredAt: row.expired_at,
      penaltyPoints: Number(row.penalty_points || 0),
      monthKey: row.month_key,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
    });
    map.set(row.hr_uid, entry);
  }
  return map;
}

export async function routeHelpdesk(req, env, url, helpers) {
  const rawPath = url.pathname;
  if (!rawPath.startsWith('/helpdesk/') && !rawPath.startsWith('/helpdesk/')) return null;
  const path = rawPath.replace(/^\/voiceup\//, '/helpdesk/');

  try {
    if (path === '/helpdesk/config' && req.method === 'GET') {
      const amit = await getSoleHrResolver(env);
      return json({
        configured: Boolean(amit),
        hrManagerUid: amit?.uid || null,
        hrManagerName: amit ? SOLE_HR_DISPLAY_NAME : null,
        soleHrRecipient: true,
      });
    }

    if (path === '/helpdesk/config' && req.method === 'PUT') {
      return json(
        `VoiceUp routes all issues solely to ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID})`,
        409,
      );
    }

    if (path === '/helpdesk/issues' && req.method === 'POST') {
      const d = await req.json();
      const actorUid = String(d.actorUid || '').trim();
      assert(actorUid, 'Authenticated user required', 401);
      const title = String(d.title || '').trim();
      const description = String(d.description || '').trim();
      assert(title.length >= 3 && title.length <= 200, 'Title must be 3–200 characters', 400);
      assert(description.length >= 3 && description.length <= 2000, 'Description must be 3–2000 characters', 400);
      const priority = normalizePriority(d.priority);
      const slaHours = PRIORITY_SLA_HOURS[priority];
      const idempotencyKey = d.idempotencyKey ? String(d.idempotencyKey).trim().slice(0, 128) : null;

      const reporter = await env.DB.prepare(
        'SELECT * FROM users WHERE uid = ? AND is_active = 1 LIMIT 1',
      ).bind(actorUid).first();
      assert(reporter, 'Reporting employee not found or inactive', 401);

      if (idempotencyKey) {
        const existingIssue = await env.DB.prepare(
          'SELECT * FROM helpdesk_issues WHERE reporter_uid = ? AND idempotency_key = ? LIMIT 1',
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
      const createdMs = Date.now();
      const t0 = new Date(createdMs).toISOString();
      const t1 = new Date(createdMs + 1).toISOString();
      const resolutionDeadline = new Date(createdMs + slaHours * 3600_000).toISOString();
      const istDay = new Date(createdMs + 19800000).toISOString().slice(0, 10);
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
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'One Time', ?, 'In Progress', ?, NULL, ?, NULL, NULL, 'none', ?, ?, NULL, NULL, ?, ?, ?, ?)`,
        ).bind(
          taskId, taskDesc, amit.uid, amit.name, amit.wa_number || '',
          reporter.uid, reporter.name, reporter.uid, reporter.name, reporter.wa_number || '',
          priority, hrDept, resolutionDeadline.slice(0, 10), `[VOICEUP_ISSUE:${issueId}]`, t0, t0, t0, istDay, monthKey,
        ),
        env.DB.prepare(
          `INSERT INTO helpdesk_issues (
            id, reporter_uid, reporter_name, task_id, hr_manager_uid,
            assigned_hr_uid, assigned_hr_name, title, description, priority,
            sla_hours, resolution_deadline, sla_remaining_seconds, sla_paused_seconds,
            sla_timer_state, status, idempotency_key,
            wa_notification_status, wa_notification_attempts,
            push_issue_created_status, push_solution_status,
            push_rejected_status, push_accepted_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'running', 'assigned', ?, 'pending', 0, 'pending', 'idle', 'idle', 'idle', ?, ?)`,
        ).bind(
          issueId, reporter.uid, reporter.name, taskId, amit.uid,
          amit.uid, SOLE_HR_DISPLAY_NAME, title, description, priority,
          slaHours, resolutionDeadline, slaHours * 3600, idempotencyKey, t0, t1,
        ),
        env.DB.prepare(
          `INSERT INTO helpdesk_issue_history (
            id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at
          ) VALUES (?, ?, 'CREATED', ?, ?, NULL, 'open', ?, ?)`,
        ).bind('vh_' + crypto.randomUUID(), issueId, reporter.uid, reporter.name, `Linked to ${taskId} · Priority: ${priority} (${slaHours}h SLA, due ${resolutionDeadline})`, t0),
        env.DB.prepare(
          `INSERT INTO helpdesk_issue_history (
            id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at
          ) VALUES (?, ?, 'AUTO_ASSIGNED', ?, ?, 'open', 'assigned', ?, ?)`,
        ).bind(
          'vh_' + crypto.randomUUID(),
          issueId,
          'system',
          'HelpDesk Router',
          `Automatically assigned to ${SOLE_HR_DISPLAY_NAME} (${amit.uid}) · SLA Penalty Warning: -${HR_PENALTY_POINTS_PER_ISSUE} score pts if not completed within ${slaHours}h SLA (max ${HR_PENALTY_MONTHLY_CAP} pts/month)`,
          t1,
        ),
        env.DB.prepare(
          'INSERT INTO logs (id, type, task_id, uid, message, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind('log_' + crypto.randomUUID(), 'TASK_CREATED', taskId, reporter.uid, `HelpDesk issue ${issueId} created (${taskId}) and auto-assigned to ${amit.uid}`, JSON.stringify({ voiceupIssueId: issueId }), t0),
        env.DB.prepare(
          `INSERT INTO task_counts_summary (assigned_to, department, status, count)
           VALUES (?, ?, 'In Progress', 1)
           ON CONFLICT(assigned_to, department, status) DO UPDATE SET count = count + 1`,
        ).bind(amit.uid, hrDept),
      ]);

      const issueRow = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(issueId).first();
      const taskRow = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(taskId).first();
      return json({ issue: issueFromRow(issueRow), task: helpers.taskFromRow(taskRow), deduplicated: false }, 201);
    }

    const notifyClaimMatch = path.match(/^\/helpdesk\/issues\/([^/]+)\/notification-(claim|result)$/);
    if (notifyClaimMatch && req.method === 'POST') {
      const id = decodeURIComponent(notifyClaimMatch[1]);
      const op = notifyClaimMatch[2];
      const d = await req.json().catch(() => ({}));
      const now = new Date().toISOString();

      if (op === 'claim') {
        const staleCutoff = new Date(Date.now() - 60_000).toISOString();
        const res = await env.DB.prepare(
          `UPDATE helpdesk_issues
           SET wa_notification_status = 'sending',
               wa_notification_attempts = wa_notification_attempts + 1,
               updated_at = ?
           WHERE id = ?
             AND (
               wa_notification_status IN ('pending', 'failed')
               OR (wa_notification_status = 'sending' AND updated_at < ?)
             )`,
        ).bind(now, id, staleCutoff).run();
        const issueRow = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(id).first();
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
        `UPDATE helpdesk_issues
         SET wa_notification_status = ?,
             wa_last_error = ?,
             wa_sent_at = CASE WHEN ? = 'sent' THEN ? ELSE wa_sent_at END,
             updated_at = ?
         WHERE id = ?`,
      ).bind(nextStatus, errText, nextStatus, now, now, id).run();
      const issueRow = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(id).first();
      return json({ issue: issueFromRow(issueRow) });
    }

    if (path === '/helpdesk/issues/my' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      assert(uid, 'uid required', 401);
      const rows = await env.DB.prepare(
        "SELECT * FROM helpdesk_issues WHERE reporter_uid = ? AND status != 'deleted' ORDER BY created_at DESC LIMIT 100",
      ).bind(uid).all();
      return json((rows.results || []).map(issueFromRow));
    }

    if (path === '/helpdesk/issues/assigned' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      const actor = await getActiveActor(env, uid);
      assert(actor, 'Unauthorized', 401);
      if (isVoiceupAdmin(actor)) {
        const rows = await env.DB.prepare(
          "SELECT * FROM helpdesk_issues WHERE status != 'deleted' ORDER BY created_at DESC LIMIT 200",
        ).all();
        return json((rows.results || []).map(issueFromRow));
      }
      if (actor.uid === SOLE_HR_RESOLVER_UID) {
        const rows = await env.DB.prepare(
          "SELECT * FROM helpdesk_issues WHERE assigned_hr_uid = ? AND status != 'deleted' ORDER BY created_at DESC LIMIT 200",
        ).bind(SOLE_HR_RESOLVER_UID).all();
        return json((rows.results || []).map(issueFromRow));
      }
      return json('Forbidden', 403);
    }

    const detailMatch = path.match(/^\/helpdesk\/issues\/([^/]+)$/);
    if (detailMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(detailMatch[1]);
      const d = await req.json().catch(() => ({}));
      const actor = await getActiveActor(env, d.actorUid || url.searchParams.get('uid') || '');
      assert(actor, 'Unauthorized', 401);
      const issue = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(id).first();
      assert(issue, 'Issue not found', 404);
      assert(issue.reporter_uid === actor.uid, 'Only the reporting employee can delete this issue', 403);
      assert(
        ['open', 'assigned'].includes(issue.status) && !issue.proposed_at,
        'Issue can only be deleted before HR proposes a solution',
        409,
      );
      const task = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
      const now = new Date().toISOString();
      const stmts = [
        env.DB.prepare(
          `UPDATE helpdesk_issues
           SET status = 'deleted', deleted_at = ?, deleted_by = ?, updated_at = ?
           WHERE id = ? AND status IN ('open', 'assigned')`,
        ).bind(now, actor.uid, now, issue.id),
        env.DB.prepare(
          `INSERT INTO helpdesk_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
           VALUES (?, ?, 'DELETED', ?, ?, ?, 'deleted', ?, ?)`,
        ).bind('vh_' + crypto.randomUUID(), issue.id, actor.uid, actor.name || actor.uid, issue.status, 'Soft-deleted by reporting employee', now),
      ];
      if (task) {
        stmts.push(
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'Dead', updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, issue.task_id),
          env.DB.prepare(
            'INSERT INTO logs (id, type, task_id, uid, message, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          ).bind('log_' + crypto.randomUUID(), 'TASK_DELETED', issue.task_id, actor.uid, `HelpDesk issue ${issue.id} soft-deleted by ${actor.uid}; task ${issue.task_id} marked Dead`, JSON.stringify({ voiceupIssueId: issue.id }), now),
        );
      }
      await env.DB.batch(stmts);
      if (task) {
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
      }
      const updatedIssue = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(issue.id).first();
      return json({ deleted: true, issue: issueFromRow(updatedIssue) });
    }

    if (detailMatch && req.method === 'GET') {
      const id = decodeURIComponent(detailMatch[1]);
      const uid = url.searchParams.get('uid') || '';
      const actor = await getActiveActor(env, uid);
      assert(actor, 'Unauthorized', 401);
      const row = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(id).first();
      assert(row, 'Issue not found', 404);
      const canAccess = isVoiceupAdmin(actor)
        || row.reporter_uid === actor.uid
        || row.assigned_hr_uid === actor.uid;
      assert(canAccess, 'Forbidden', 403);
      const historyRows = await env.DB.prepare(
        'SELECT * FROM helpdesk_issue_history WHERE issue_id = ? ORDER BY created_at ASC',
      ).bind(id).all();
      const taskRow = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(row.task_id).first();
      return json({
        issue: issueFromRow(row),
        history: (historyRows.results || []).map(historyFromRow),
        task: taskRow ? helpers.taskFromRow(taskRow) : null,
      });
    }

    const actionMatch = path.match(/^\/helpdesk\/issues\/([^/]+)\/(assign|solution|accept|reject)$/);
    if (actionMatch && req.method === 'POST') {
      const id = decodeURIComponent(actionMatch[1]);
      const action = actionMatch[2];
      const d = await req.json();
      const actor = await getActiveActor(env, d.actorUid);
      assert(actor, 'Unauthorized', 401);
      const actorUid = actor.uid;
      const actorName = actor.name || String(d.actorName || '').trim() || actorUid;

      const issue = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(id).first();
      assert(issue, 'Issue not found', 404);
      const task = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
      assert(task, 'Linked task not found', 404);

      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();

      if (action === 'assign') {
        return json(
          `HelpDesk issues are automatically assigned solely to ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID}) and cannot be reassigned`,
          403,
        );
      }

      if (action === 'solution') {
        const canResolve = isVoiceupAdmin(actor)
          || (actorUid === SOLE_HR_RESOLVER_UID && issue.assigned_hr_uid === SOLE_HR_RESOLVER_UID);
        assert(
          canResolve,
          `Only HelpDesk Admin or ${SOLE_HR_DISPLAY_NAME} (${SOLE_HR_RESOLVER_UID}) can propose a resolution`,
          403,
        );
        assert(['assigned', 'rejected'].includes(issue.status), 'Resolution can only be proposed for assigned or rejected issues', 409);
        const solution = String(d.solution || '').trim();
        assert(solution.length >= 3 && solution.length <= 2000, 'Proposed solution must be 3–2000 characters', 400);

        const slaBefore = computeSlaFields(issue, nowMs);
        const remainingAtPause = slaBefore.slaRemainingSeconds != null ? slaBefore.slaRemainingSeconds : 0;

        await env.DB.batch([
          env.DB.prepare(
            `UPDATE helpdesk_issues
             SET status = 'solution_proposed', proposed_solution = ?, proposed_at = ?,
                 sla_timer_state = 'paused', sla_paused_at = ?, sla_remaining_seconds = ?,
                 push_solution_status = 'pending', updated_at = ?
             WHERE id = ? AND status = ?`,
          ).bind(solution, now, now, remainingAtPause, now, issue.id, issue.status),
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'Completed', completed_at = COALESCE(completed_at, ?), updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, now, issue.task_id),
          env.DB.prepare(
            `INSERT INTO helpdesk_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
             VALUES (?, ?, 'SOLUTION_PROPOSED', ?, ?, ?, 'solution_proposed', ?, ?)`,
          ).bind('vh_' + crypto.randomUUID(), issue.id, actorUid, actorName, issue.status, `${solution} [SLA paused at ${now}; remaining ${remainingAtPause}s]`, now),
        ]);
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
        const updatedIssue = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(issue.id).first();
        return json({ issue: issueFromRow(updatedIssue), task: helpers.taskFromRow(updatedTask) });
      }

      if (action === 'accept') {
        assert(issue.reporter_uid === actorUid, 'Only the original reporting employee can accept the resolution', 403);
        assert(issue.status === 'solution_proposed', 'Resolution must be proposed before acceptance', 409);

        const pausedAtMs = issue.sla_paused_at ? Date.parse(issue.sla_paused_at) : nowMs;
        const pausedDelta = Math.max(0, Math.floor((nowMs - pausedAtMs) / 1000));
        const totalPaused = Math.max(0, Number(issue.sla_paused_seconds || 0)) + pausedDelta;

        await env.DB.batch([
          env.DB.prepare(
            `UPDATE helpdesk_issues
             SET status = 'resolved', accepted_at = ?, sla_timer_state = 'resolved',
                 sla_paused_seconds = ?, push_accepted_status = 'pending', updated_at = ?
             WHERE id = ? AND status = 'solution_proposed'`,
          ).bind(now, totalPaused, now, issue.id),
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'Verified', verified_at = ?, updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, now, issue.task_id),
          env.DB.prepare(
            `INSERT INTO helpdesk_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
             VALUES (?, ?, 'ACCEPTED', ?, ?, 'solution_proposed', 'resolved', ?, ?)`,
          ).bind('vh_' + crypto.randomUUID(), issue.id, actorUid, actorName, String(d.note || 'Accepted by reporter').trim(), now),
        ]);
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
        const updatedIssue = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(issue.id).first();
        return json({ issue: issueFromRow(updatedIssue), task: helpers.taskFromRow(updatedTask) });
      }

      if (action === 'reject') {
        assert(issue.reporter_uid === actorUid, 'Only the original reporting employee can reject the resolution', 403);
        assert(issue.status === 'solution_proposed', 'Resolution must be proposed before rejection', 409);
        const reason = String(d.reason || '').trim();
        assert(reason.length >= 3 && reason.length <= 1000, 'Rejection reason must be 3–1000 characters', 400);

        const pausedAtMs = issue.sla_paused_at ? Date.parse(issue.sla_paused_at) : nowMs;
        const pausedDelta = Math.max(0, Math.floor((nowMs - pausedAtMs) / 1000));
        const totalPaused = Math.max(0, Number(issue.sla_paused_seconds || 0)) + pausedDelta;
        const resumedSla = computeSlaFields({
          ...issue,
          status: 'rejected',
          sla_timer_state: 'running',
          sla_paused_seconds: totalPaused,
        }, nowMs);
        const remainingOnResume = resumedSla.slaRemainingSeconds != null
          ? resumedSla.slaRemainingSeconds
          : (issue.sla_remaining_seconds != null ? Number(issue.sla_remaining_seconds) : 0);

        await env.DB.batch([
          env.DB.prepare(
            `UPDATE helpdesk_issues
             SET status = 'rejected', rejection_reason = ?, rejected_at = ?,
                 sla_timer_state = 'running', sla_resumed_at = ?, sla_paused_seconds = ?,
                 sla_remaining_seconds = ?, push_rejected_status = 'pending', updated_at = ?
             WHERE id = ? AND status = 'solution_proposed'`,
          ).bind(reason, now, now, totalPaused, remainingOnResume, now, issue.id),
          env.DB.prepare(
            `UPDATE tasks_current
             SET status = 'In Progress', completed_at = NULL, verified_at = NULL, updated_at = ?
             WHERE task_id = ?`,
          ).bind(now, issue.task_id),
          env.DB.prepare(
            `INSERT INTO helpdesk_issue_history (id, issue_id, action, actor_uid, actor_name, from_status, to_status, note, created_at)
             VALUES (?, ?, 'REJECTED', ?, ?, 'solution_proposed', 'rejected', ?, ?)`,
          ).bind('vh_' + crypto.randomUUID(), issue.id, actorUid, actorName, `${reason} [SLA resumed at ${now}; total paused ${totalPaused}s]`, now),
        ]);
        const updatedTask = await env.DB.prepare('SELECT * FROM tasks_current WHERE task_id = ?').bind(issue.task_id).first();
        await helpers.adjustTaskCount?.(env, task, updatedTask);
        const updatedIssue = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(issue.id).first();
        return json({ issue: issueFromRow(updatedIssue), task: helpers.taskFromRow(updatedTask) });
      }
    }

    const pushMatch = path.match(/^\/helpdesk\/issues\/([^/]+)\/push-(claim|result)$/);
    if (pushMatch && req.method === 'POST') {
      const id = decodeURIComponent(pushMatch[1]);
      const op = pushMatch[2];
      const d = await req.json().catch(() => ({}));
      const eventMap = {
        issue_created: 'push_issue_created_status',
        solution_proposed: 'push_solution_status',
        issue_rejected: 'push_rejected_status',
        issue_accepted: 'push_accepted_status',
      };
      const event = Object.prototype.hasOwnProperty.call(eventMap, d.event) ? d.event : 'issue_created';
      const col = eventMap[event];
      const now = new Date().toISOString();

      if (op === 'claim') {
        const res = await env.DB.prepare(
          `UPDATE helpdesk_issues
           SET ${col} = 'sending', updated_at = ?
           WHERE id = ? AND ${col} = 'pending'`,
        ).bind(now, id).run();
        const issueRow = await env.DB.prepare('SELECT * FROM helpdesk_issues WHERE id = ?').bind(id).first();
        assert(issueRow, 'Issue not found', 404);
        const claimed = Number(res?.meta?.changes || 0) > 0;
        if (!claimed) {
          return json({ claimed: false, issue: issueFromRow(issueRow), tokens: [] });
        }

        let tokens = [];
        if (event === 'solution_proposed') {
          const tokenRows = await env.DB.prepare(
            'SELECT token FROM helpdesk_device_tokens WHERE uid = ?',
          ).bind(issueRow.reporter_uid).all();
          tokens = (tokenRows.results || []).map(r => r.token);
        } else if (event === 'issue_created') {
          const targetUid = issueRow.assigned_hr_uid || SOLE_HR_RESOLVER_UID;
          const tokenRows = await env.DB.prepare(
            'SELECT token FROM helpdesk_device_tokens WHERE uid = ?',
          ).bind(targetUid).all();
          tokens = (tokenRows.results || []).map(r => r.token);
        } else {
          const hrUid = issueRow.assigned_hr_uid || SOLE_HR_RESOLVER_UID;
          const tokenRows = await env.DB.prepare(
            `SELECT DISTINCT dt.token
             FROM helpdesk_device_tokens dt
             JOIN users u ON u.uid = dt.uid
             WHERE u.is_active = 1 AND (dt.uid = ? OR LOWER(u.role) = 'admin')`,
          ).bind(hrUid).all();
          tokens = (tokenRows.results || []).map(r => r.token);
        }

        return json({
          claimed: true,
          issue: issueFromRow(issueRow),
          tokens,
        });
      }

      const nextStatus = d.status === 'sent' ? 'sent' : 'failed';
      await env.DB.prepare(
        `UPDATE helpdesk_issues SET ${col} = ?, updated_at = ? WHERE id = ?`,
      ).bind(nextStatus, now, id).run();
      if (Array.isArray(d.invalidTokens) && d.invalidTokens.length > 0) {
        for (const badToken of d.invalidTokens) {
          await env.DB.prepare('DELETE FROM helpdesk_device_tokens WHERE token = ?').bind(String(badToken)).run().catch(() => {});
        }
      }
      return json({ ok: true, status: nextStatus });
    }

    if (path === '/helpdesk/device-tokens' && req.method === 'POST') {
      const d = await req.json().catch(() => ({}));
      const actor = await getActiveActor(env, d.actorUid);
      assert(actor, 'Unauthorized', 401);
      const token = String(d.token || '').trim();
      assert(token.length >= 20 && token.length <= 4096, 'Valid device token required', 400);
      const platform = String(d.platform || 'android').trim().slice(0, 32) || 'android';
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO helpdesk_device_tokens (id, uid, token, platform, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET uid = excluded.uid, platform = excluded.platform, updated_at = excluded.updated_at`,
      ).bind('dt_' + crypto.randomUUID(), actor.uid, token, platform, now, now).run();
      return json({ registered: true, uid: actor.uid });
    }

    if (path === '/helpdesk/device-tokens' && req.method === 'DELETE') {
      const d = await req.json().catch(() => ({}));
      const actor = await getActiveActor(env, d.actorUid);
      assert(actor, 'Unauthorized', 401);
      const token = String(d.token || '').trim();
      if (token) {
        await env.DB.prepare(
          'DELETE FROM helpdesk_device_tokens WHERE uid = ? AND token = ?',
        ).bind(actor.uid, token).run();
      } else {
        await env.DB.prepare(
          'DELETE FROM helpdesk_device_tokens WHERE uid = ?',
        ).bind(actor.uid).run();
      }
      return json({ removed: true });
    }

    if (path === '/helpdesk/penalties/evaluate' && req.method === 'POST') {
      const d = await req.json().catch(() => ({}));
      const nowMs = typeof d.nowMs === 'number' ? d.nowMs : Date.now();
      const result = await evaluateHrSlaPenalties(env, nowMs);
      return json(result);
    }

    if (path === '/helpdesk/penalties' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      const monthKey = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
      const actor = await getActiveActor(env, uid);
      assert(actor, 'Unauthorized', 401);
      const isAdmin = isVoiceupAdmin(actor);
      const isHr = isEligibleHrForPenalty(actor);
      assert(isAdmin || isHr, 'Forbidden', 403);

      await evaluateHrSlaPenalties(env).catch(() => {});
      const map = await getHrPenaltySummaryMap(env, monthKey);
      const items = isAdmin
        ? Array.from(map.values())
        : [map.get(actor.uid) || { hrUid: actor.uid, hrName: actor.name, monthKey, overdueCount: 0, penaltyPoints: 0, penalties: [] }];
      return json({ monthKey, items });
    }

    return json('Not found', 404);
  } catch (error) {
    return json(error.message || 'HelpDesk operation failed', error.status || 500);
  }
}
