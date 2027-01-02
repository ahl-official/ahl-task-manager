import { routeLifecycle } from './lifecycle.js';
import { routeReadOptimizations, aggregatePeriods, getCachedRead, cacheRead, invalidateReadCache, syncCachedTasksFromMutation, adjustTaskCount, ensureTaskCountsTable } from './read-optimizations.js';
import { routeIdeas } from './ideas.js';
import { routeDrafts } from './drafts.js';
import { routeRecordings, routeDevSite } from './recordings.js';
import { routeAppUpdate } from './app-update.js';
import { routeTrash, ensureDeletionsTable } from './trash.js';
import { routeHelpdesk, evaluateHrSlaPenalties, getHrPenaltySummaryMap } from './helpdesk.js';
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// ../lib/utils/names.ts
function normalizePersonName(value) {
  let s = String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  s = s.replace(/\b(sir|mam|ma'am|g|j|hr|ahl)\b/gi, "").trim().replace(/\s+/g, " ");
  return s;
}
__name(normalizePersonName, "normalizePersonName");

// ../lib/mis/weeklyOff.ts
var SALON_DAILY_DOERS = /* @__PURE__ */ new Set([
  "aditi",
  "anita",
  "aparna",
  "arantxa",
  "azhar",
  "bindu",
  "daizy",
  "divya",
  "elma",
  "gauri",
  "jagruti",
  "jaieza",
  "jitu",
  "khushi",
  "mehjabeen",
  "mohit",
  "niddhi",
  "ninsi",
  "parth",
  "pooja",
  "rahul",
  "rahul singh",
  "ramesh",
  "sejal",
  "susmita",
  "tuba",
  "vishakha"
]);
function isSalonDailyDoer(name) {
  const key = normalizePersonName(name);
  return Boolean(key && SALON_DAILY_DOERS.has(key));
}
__name(isSalonDailyDoer, "isSalonDailyDoer");
function isoWeekday(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return 0;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}
__name(isoWeekday, "isoWeekday");
function isDailyWeeklyOff(dateStr, personName) {
  return false;
}
__name(isDailyWeeklyOff, "isDailyWeeklyOff");

// ../lib/mis/periodMaterialize.ts
function weekStartMonday(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = dt.getUTCDay();
  const iso = dow === 0 ? 7 : dow;
  dt.setUTCDate(dt.getUTCDate() - (iso - 1));
  return dt.toISOString().slice(0, 10);
}
__name(weekStartMonday, "weekStartMonday");
function monthBounds(monthKey) {
  const [ys, ms] = monthKey.split("-");
  const year = Number(ys);
  const month = Number(ms);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    year,
    month,
    lastDay,
    start: `${monthKey}-01`,
    end: `${monthKey}-${String(lastDay).padStart(2, "0")}`
  };
}
__name(monthBounds, "monthBounds");
function eachDateInRange(start, end) {
  const out = [];
  const [ys, ms, ds] = start.split("-").map(Number);
  const [ye, me, de] = end.split("-").map(Number);
  const cur = new Date(Date.UTC(ys, ms - 1, ds, 12, 0, 0));
  const last = new Date(Date.UTC(ye, me - 1, de, 12, 0, 0));
  while (cur <= last) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}
__name(eachDateInRange, "eachDateInRange");
function buildMonthPeriodRows(template, monthKey) {
  const cat = String(template.category || "Daily");
  const catLower = cat.toLowerCase();
  const { start: monthStart, end: monthEnd } = monthBounds(monthKey);
  const explicitStart = String(
    template.startDate ||
    template.dueDate ||
    template.metadata?.startDate ||
    template.metadata?.dueDate ||
    ""
  ).slice(0, 10);
  const created = String(template.createdAt || "").slice(0, 10);
  const effectiveStart = explicitStart || created;
  const fromDate = effectiveStart && effectiveStart > monthStart ? effectiveStart : monthStart;
  const base = {
    templateId: template.id,
    monthKey,
    category: cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase(),
    title: String(template.title || template.description || "Recurring Task").trim(),
    description: String(template.description || template.title || "").trim(),
    assignedTo: String(template.assignedTo || ""),
    assignedToName: String(template.assignedToName || "Unassigned"),
    department: String(template.department || "")
  };
  if (fromDate > monthEnd) return [];
  if (catLower === "daily") {
    return eachDateInRange(fromDate, monthEnd).map((d) => ({
      ...base,
      periodKey: d,
      dueDate: d,
      periodStart: d,
      periodEnd: d
    }));
  }
  if (catLower === "weekly") {
    const dueDow = template.dayOfWeek != null && template.dayOfWeek >= 1 && template.dayOfWeek <= 7 ? Number(template.dayOfWeek) : 5;
    const rows = [];
    const seen = /* @__PURE__ */ new Set();
    for (const d of eachDateInRange(monthStart, monthEnd)) {
      const [y, m, day] = d.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, day, 12, 0, 0));
      const dow = dt.getUTCDay();
      const iso = dow === 0 ? 7 : dow;
      if (iso !== dueDow) continue;
      if (d < fromDate) continue;
      const periodKey = weekStartMonday(d);
      if (seen.has(periodKey)) continue;
      seen.add(periodKey);
      const weekEnd = (() => {
        const mon = /* @__PURE__ */ new Date(`${periodKey}T12:00:00Z`);
        mon.setUTCDate(mon.getUTCDate() + 6);
        return mon.toISOString().slice(0, 10);
      })();
      rows.push({
        ...base,
        periodKey,
        dueDate: d,
        periodStart: periodKey,
        periodEnd: weekEnd
      });
    }
    return rows;
  }
  if (catLower === "monthly") {
    if (effectiveStart && effectiveStart.slice(0, 7) > monthKey) return [];
    const dueDay = template.dayOfMonth != null && template.dayOfMonth >= 1 ? Math.min(Number(template.dayOfMonth), monthBounds(monthKey).lastDay) : monthBounds(monthKey).lastDay;
    const dueDate = `${monthKey}-${String(dueDay).padStart(2, "0")}`;
    if (effectiveStart && effectiveStart > dueDate) return [];
    return [{
      ...base,
      periodKey: monthKey,
      dueDate,
      periodStart: monthStart,
      periodEnd: monthEnd
    }];
  }
  return [];
}
__name(buildMonthPeriodRows, "buildMonthPeriodRows");
function periodRowId(templateId, periodKey) {
  return `${templateId}:${periodKey}`;
}
__name(periodRowId, "periodRowId");

// worker/src/index.ts
var JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
var ACTIVE_STATUSES = ["Pending Accept", "In Progress", "Delay Requested", "Overdue"];
var DROPPED_LOG_TYPES = /* @__PURE__ */ new Set(["WEBHOOK_RAW"]);
function json(data, init = {}) {
  return new Response(JSON.stringify(data), { ...init, headers: { ...JSON_HEADERS, ...init.headers ?? {} } });
}
__name(json, "json");
function safeBinds(values) {
  return values.map((v) => v === void 0 ? null : v);
}
__name(safeBinds, "safeBinds");
function wrapDb(db) {
  if (!db || typeof db.prepare !== "function") return db;
  return {
    prepare(query) {
      const stmt = db.prepare(query);
      return {
        bind(...values) {
          return stmt.bind(...safeBinds(values));
        },
        first() {
          return stmt.first();
        },
        all() {
          return stmt.all();
        },
        run() {
          return stmt.run();
        }
      };
    },
    batch(statements) {
      return db.batch(statements);
    }
  };
}
__name(wrapDb, "wrapDb");
function normalizeWa(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("91") && digits.length >= 12) return digits;
  const last10 = digits.slice(-10);
  if (last10.length === 10) return `91${last10}`;
  return digits;
}
__name(normalizeWa, "normalizeWa");
function waLast10(raw) {
  return normalizeWa(raw).slice(-10);
}
__name(waLast10, "waLast10");
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
__name(nowIso, "nowIso");
function randomId(prefix = "") {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(randomId, "randomId");
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(sha256, "sha256");
function corsHeaders(env) {
  return {
    "access-control-allow-origin": env.APP_ORIGIN || "https://ahl-task-manager.vercel.app",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization"
  };
}
__name(corsHeaders, "corsHeaders");
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0 && ba.length > 0;
}
__name(constantTimeEqual, "constantTimeEqual");
function requireSecret(req, env) {
  const got = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!got) return false;
  const candidates = [env.API_SHARED_SECRET, env.API_SHARED_SECRET_PREVIOUS].filter(Boolean);
  if (candidates.length === 0) return false;
  let matched = false;
  for (const candidate of candidates) {
    if (constantTimeEqual(got, String(candidate))) matched = true;
  }
  return matched;
}
__name(requireSecret, "requireSecret");
async function body(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}
__name(body, "body");
function userFromRow(row) {
  if (!row) return null;
  return {
    uid: row.uid,
    name: row.name,
    rawName: row.raw_name || "",
    email: row.email || "",
    waNumber: row.wa_number,
    waNumberLast10: row.wa_number_last10,
    role: row.role || "member",
    department: row.department || "",
    isActive: row.is_active !== 0,
    waCommandsDisabled: row.wa_commands_disabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
__name(userFromRow, "userFromRow");
function taskFromRow(row) {
  if (!row) return null;
  return {
    taskId: row.task_id,
    description: row.description,
    assignedTo: row.assigned_to,
    assignedToName: row.assigned_to_name,
    assignedToWa: row.assigned_to_wa,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    handoffUid: row.handoff_uid,
    handoffName: row.handoff_name,
    handoffWa: row.handoff_wa || "",
    category: row.category,
    priority: row.priority,
    status: row.status,
    department: row.department || "",
    startDate: row.start_date,
    endDate: row.end_date,
    delayedDate: row.delayed_date,
    delayReason: row.delay_reason,
    revisionStatus: row.revision_status || "none",
    notes: row.notes,
    acceptedAt: row.accepted_at,
    completedAt: row.completed_at,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    dayKey: row.day_key,
    weekKey: row.week_key,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    monthKey: row.month_key
  };
}
__name(taskFromRow, "taskFromRow");
function scoreFromRow(row) {
  return {
    uid: row.uid,
    name: row.name,
    department: row.department || "",
    waNumber: row.wa_number || "",
    tasksAssigned: row.tasks_assigned || 0,
    tasksCompleted: row.tasks_completed || 0,
    onTimeCount: row.on_time_count || 0,
    lateCount: row.late_count || 0,
    monthlyScore: row.monthly_score || 0,
    lastUpdated: row.last_updated
  };
}
__name(scoreFromRow, "scoreFromRow");
function departmentFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    isActive: row.is_active !== 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
__name(departmentFromRow, "departmentFromRow");
function revisionFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name,
    requestedDate: row.requested_date,
    reason: row.reason,
    status: row.status,
    type: row.type || 'delay',
    decidedBy: row.decided_by,
    decidedByName: row.decided_by_name,
    decidedAt: row.decided_at,
    createdAt: row.created_at
  };
}
__name(revisionFromRow, "revisionFromRow");
function crmLeadFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    companyName: row.company_name || row.name || "",
    contactName: row.contact_name || row.name || "",
    phone: row.phone || "",
    email: row.email || null,
    source: row.source || "Manual",
    stage: row.stage || row.status || "New",
    ownerUid: row.owner_uid || "",
    ownerName: row.owner_name || "",
    notes: row.notes || null,
    nextFollowUp: row.next_follow_up || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
__name(crmLeadFromRow, "crmLeadFromRow");
function automationFromRow(row) {
  if (!row) return null;
  const config = JSON.parse(row.config_json || "{}");
  return {
    id: row.id,
    name: row.name,
    trigger: config.trigger || row.type || "Task Overdue",
    action: config.action || "Notify Admin",
    target: config.target || "",
    messageTemplate: config.messageTemplate || "",
    isActive: row.is_active !== 0,
    createdBy: config.createdBy || "",
    createdByName: config.createdByName || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
__name(automationFromRow, "automationFromRow");
async function sendWhatsApp(env, to, message) {
  if (env.DISABLE_ALL_WHATSAPP === "true" || env.DISABLE_ALL_WHATSAPP === "1") {
    return { ok: false, error: "All WhatsApp sending disabled (DISABLE_ALL_WHATSAPP)" };
  }
  const base = env.WAHA_URL?.replace(/\/$/, "");
  const session = env.WAHA_SESSION;
  if (!base) return { ok: false, error: "WAHA_URL is not configured" };
  const res = await fetch(`${base}/api/sendText`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...env.WAHA_API_KEY ? { "X-Api-Key": env.WAHA_API_KEY } : {}
    },
    body: JSON.stringify({
      session,
      chatId: `${normalizeWa(to)}@c.us`,
      text: message
    })
  });
  if (!res.ok) return { ok: false, error: await res.text() };
  return { ok: true };
}
__name(sendWhatsApp, "sendWhatsApp");
async function log(env, type, message, opts = {}) {
  if (DROPPED_LOG_TYPES.has(type)) return;
  if (type === "SEND_WA" && /^Sent to\b/.test(message)) return;
  if (type === "REMINDER" && /\bsent\b/i.test(message)) return;
  await env.DB.prepare(
    "INSERT INTO logs (id, type, task_id, uid, message, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(randomId("log_"), type, opts.taskId || null, opts.uid || null, message, JSON.stringify(opts.meta || {}), nowIso()).run();
}
__name(log, "log");
async function routeAuth(req, env, path) {
  if (path === "/auth/login" && req.method === "POST") {
    const data = await body(req);
    const last10 = waLast10(data.waNumber);
    if (last10.length !== 10) return json({ success: false, error: "WhatsApp number required" }, { status: 400 });
    const row = await env.DB.prepare("SELECT * FROM users WHERE wa_number_last10 = ? AND is_active = 1 LIMIT 1").bind(last10).first();
    const user = userFromRow(row);
    if (!user) return json({ success: false, error: "User not found or inactive" }, { status: 401 });
    const windowStart = new Date(Date.now() - 10 * 60 * 1e3).toISOString();
    const recentCount = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM otp_sessions WHERE uid = ? AND created_at >= ?"
    ).bind(user.uid, windowStart).first();
    if (Number(recentCount?.cnt || 0) >= 5) {
      return json({ success: false, error: "Too many OTP requests. Please wait a few minutes and try again." }, { status: 429 });
    }
    let random;
    do { random=crypto.getRandomValues(new Uint32Array(1))[0]; } while(random >= 4294800000);
    const otp=String(100000+random%900000);
    const sessionId = randomId("otp_");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1e3).toISOString();
    await env.DB.prepare("INSERT INTO otp_sessions (id, uid, otp_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)").bind(sessionId, user.uid, await sha256(`${sessionId}:${otp}`), expiresAt, nowIso()).run();
    const sent = await sendWhatsApp(env, user.waNumber, `Your AHL Task Manager OTP is ${otp}. It expires in 10 minutes.`);
    if (!sent.ok) return json({ success: false, error: "OTP could not be sent on WhatsApp. Please ask admin to check the WAHA session." }, { status: 502 });
    await log(env, "INBOUND_WA", `OTP login requested: ${user.name}`, { uid: user.uid });
    return json({ success: true, data: { sessionId, expiresAt } });
  }
  if (path === "/auth/verify-otp" && req.method === "POST") {
    const data = await body(req);
    const sessionId = String(data.sessionId || "");
    const otp = String(data.otp || "").replace(/\D/g, "");
    if (!sessionId || otp.length !== 6) return json({ success: false, error: "OTP session and code are required" }, { status: 400 });
    const session = await env.DB.prepare("SELECT * FROM otp_sessions WHERE id = ? LIMIT 1").bind(sessionId).first();
    if (!session || session.used_at) return json({ success: false, error: "OTP session expired or already used" }, { status: 401 });
    if (new Date(session.expires_at).getTime() < Date.now()) return json({ success: false, error: "OTP expired" }, { status: 401 });
    if (Number(session.failed_attempts || 0) >= 5) return json({ success: false, error: "Too many invalid OTP attempts. Request a new OTP." }, { status: 429 });
    if (session.otp_hash !== await sha256(`${sessionId}:${otp}`)) {
      await env.DB.prepare("UPDATE otp_sessions SET failed_attempts = COALESCE(failed_attempts, 0) + 1 WHERE id = ?").bind(sessionId).run().catch(() => {});
      return json({ success: false, error: "Invalid OTP" }, { status: 401 });
    }
    const user = userFromRow(await env.DB.prepare("SELECT * FROM users WHERE uid = ? AND is_active = 1 LIMIT 1").bind(session.uid).first());
    if (!user) return json({ success: false, error: "User not found or inactive" }, { status: 401 });
    await env.DB.prepare("UPDATE otp_sessions SET used_at = ? WHERE id = ?").bind(nowIso(), sessionId).run();
    await log(env, "INBOUND_WA", `OTP login verified: ${user.name}`, { uid: user.uid });
    return json({ success: true, data: { user } });
  }
  return null;
}
__name(routeAuth, "routeAuth");
async function routeUsers(req, env, url) {
  if (url.pathname === "/users" && req.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM users ORDER BY name").all();
    return json({ success: true, data: rows.results.map(userFromRow) });
  }
  if (url.pathname === "/users/by-wa" && req.method === "GET") {
    const user = userFromRow(await env.DB.prepare("SELECT * FROM users WHERE wa_number_last10 = ? AND is_active = 1 LIMIT 1").bind(waLast10(url.searchParams.get("wa"))).first());
    return json({ success: true, data: user });
  }
  if (url.pathname === "/users/by-uid" && req.method === "GET") {
    const user = userFromRow(await env.DB.prepare("SELECT * FROM users WHERE uid = ? LIMIT 1").bind(url.searchParams.get("uid")).first());
    return json({ success: true, data: user });
  }
  if (url.pathname === "/users" && req.method === "POST") {
    const data = await body(req);
    const uid = data.uid || randomId("user_");
    const wa = normalizeWa(data.waNumber);
    const now = nowIso();
    await env.DB.prepare(
      "INSERT INTO users (uid, name, raw_name, email, wa_number, wa_number_last10, role, department, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)"
    ).bind(uid, data.name || "", data.rawName || "", data.email || "", wa, waLast10(wa), data.role || "member", data.department || "", now, now).run();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO scores (uid, name, department, wa_number, tasks_assigned, tasks_completed, on_time_count, late_count, monthly_score, last_updated) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, ?)"
    ).bind(uid, data.name || "", data.department || "", wa, now).run();
    return json({ success: true, data: { uid } }, { status: 201 });
  }
  if (url.pathname === "/users" && req.method === "PATCH") {
    const data = await body(req);
    if (!data.uid) return json({ success: false, error: "User id is required" }, { status: 400 });
    const current = userFromRow(await env.DB.prepare("SELECT * FROM users WHERE uid = ? LIMIT 1").bind(data.uid).first());
    if (!current) return json({ success: false, error: "User not found" }, { status: 404 });
    const wa = data.waNumber ? normalizeWa(data.waNumber) : current.waNumber;
    const waCommandsDisabled = data.waCommandsDisabled !== void 0 ? (data.waCommandsDisabled ? 1 : 0) : (current.waCommandsDisabled ? 1 : 0);
    const nextRole = data.role ?? current.role;
    const nextIsActive = data.isActive === false ? 0 : 1;
    await env.DB.prepare("UPDATE users SET name = ?, wa_number = ?, wa_number_last10 = ?, role = ?, department = ?, is_active = ?, wa_commands_disabled = ?, updated_at = ? WHERE uid = ?").bind(data.name ?? current.name, wa, waLast10(wa), nextRole, data.department ?? current.department, nextIsActive, waCommandsDisabled, nowIso(), data.uid).run();
    await env.DB.prepare("UPDATE scores SET name = ?, department = ?, wa_number = ?, last_updated = ? WHERE uid = ?").bind(data.name ?? current.name, data.department ?? current.department, wa, nowIso(), data.uid).run();
    // Only privilege/access changes are audit-logged here, not every routine edit (name, department, WA number).
    if (nextRole !== current.role) {
      await log(env, "USER_ROLE_CHANGED", `${current.name} (${data.uid}) role changed: ${current.role} -> ${nextRole}`, { uid: data.uid }).catch(() => {});
    }
    if (Boolean(nextIsActive) !== current.isActive) {
      await log(env, nextIsActive ? "USER_REACTIVATED" : "USER_DEACTIVATED", `${current.name} (${data.uid}) ${nextIsActive ? "reactivated" : "deactivated"}`, { uid: data.uid }).catch(() => {});
    }
    return json({ success: true, data: userFromRow(await env.DB.prepare("SELECT * FROM users WHERE uid = ?").bind(data.uid).first()) });
  }
  if (url.pathname === "/users" && req.method === "DELETE") {
    const uid = url.searchParams.get("uid");
    if (!uid) return json({ success: false, error: "User id is required" }, { status: 400 });
    const now = nowIso();
    // Keep task history, but automatically mark any open / pending tasks assigned to the deleted user as Dead
    await env.DB.prepare(
      "UPDATE tasks_current SET status = 'Dead', updated_at = ?, notes = CASE WHEN notes IS NULL OR notes = '' THEN '[User deleted] Task automatically marked dead' ELSE notes || ' | [User deleted] Task automatically marked dead' END WHERE assigned_to = ? AND status NOT IN ('Completed', 'Verified', 'Dead')"
    ).bind(now, uid).run();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM scores WHERE uid = ?").bind(uid),
      env.DB.prepare("DELETE FROM users WHERE uid = ?").bind(uid)
    ]);
    await env.DB.prepare("DELETE FROM task_counts_summary WHERE assigned_to = ?").bind(uid).run();
    await log(env, "USER_DELETED", `User ${uid} deleted; pending tasks marked Dead`, { uid }).catch(() => {});
    return json({ success: true });
  }
  return null;
}
__name(routeUsers, "routeUsers");
async function routeDepartments(req, env, url) {
  if (url.pathname === "/departments" && req.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM departments WHERE is_active = 1 ORDER BY name LIMIT 100").all();
    return json({ success: true, data: rows.results.map(departmentFromRow) });
  }
  if (url.pathname === "/departments" && req.method === "POST") {
    const data = await body(req);
    const name = String(data.name || "").trim().replace(/\s+/g, " ");
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const now = nowIso();
    await env.DB.prepare("INSERT INTO departments (id, name, is_active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)").bind(id, name, now, now).run();
    return json({ success: true, data: { id, name, isActive: true, createdAt: now, updatedAt: now } }, { status: 201 });
  }
  if (url.pathname === "/departments" && req.method === "DELETE") {
    if (url.searchParams.get("all") === "true") {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM departments"),
        env.DB.prepare("UPDATE users SET department = '', updated_at = ?").bind(nowIso())
      ]);
      await log(env, "DEPARTMENTS_PURGED", "All departments deleted and user department assignments cleared", {}).catch(() => {});
      return json({ success: true });
    }
    const id = url.searchParams.get("id");
    if (!id) return json({ success: false, error: "Department id is required" }, { status: 400 });
    const dep = await env.DB.prepare("SELECT * FROM departments WHERE id = ?").bind(id).first();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM departments WHERE id = ?").bind(id),
      env.DB.prepare("UPDATE users SET department = '', updated_at = ? WHERE department = ?").bind(nowIso(), dep?.name || "")
    ]);
    await log(env, "DEPARTMENT_DELETED", `Department "${dep?.name || id}" deleted; member department assignments cleared`, {}).catch(() => {});
    return json({ success: true });
  }
  return null;
}
__name(routeDepartments, "routeDepartments");
async function nextTaskId(env) {
  try {
    // Fast path: atomically increment established sequence in 1 query (1 row read, 1 row written)
    const row2 = await env.DB.prepare(
      `UPDATE task_counters
       SET current_value = current_value + 1
       WHERE id = 'tasks' AND current_value > 0
       RETURNING current_value`
    ).first();
    if (row2?.current_value) {
      return `T-${String(row2.current_value).padStart(4, "0")}`;
    }
    // Cold start initialization: only runs if counter row doesn't exist or is 0
    await env.DB.prepare("INSERT OR IGNORE INTO task_counters (id, current_value) VALUES ('tasks', 0)").run();
    const row = await env.DB.prepare(
      "SELECT task_id FROM tasks_current WHERE task_id LIKE 'T-%' ORDER BY created_at DESC LIMIT 1"
    ).first();
    let nextNum = 1;
    if (row?.task_id) {
      const match = row.task_id.match(/T-(\d+)/i);
      if (match) {
        nextNum = parseInt(match[1], 10) + 1;
      }
    }
    await env.DB.prepare("UPDATE task_counters SET current_value = ? WHERE id = 'tasks'").bind(nextNum).run();
    return `T-${String(nextNum).padStart(4, "0")}`;
  } catch {
  }
  return `T-${Date.now().toString().slice(-4)}`;
}
__name(nextTaskId, "nextTaskId");
function periodFields(dateValue) {
  let date = dateValue ? new Date(dateValue) : /* @__PURE__ */ new Date();
  if (isNaN(date.getTime())) {
    date = /* @__PURE__ */ new Date();
  }
  const dayKey = date.toISOString().slice(0, 10);
  const monthKey = date.toISOString().slice(0, 7);
  return { dayKey, monthKey };
}
__name(periodFields, "periodFields");

// --- Backend MIS auto-recompute (delegation bucket) -------------------------------
// Refresh the affected person's saved delegation bucket after a One Time task
// write. Closed weeks are updated only when a published snapshot exists.
// The assignee filter uses idx_tasks_assignee_created.
// Checklist/FMS buckets are preserved from the last stored snapshot — this task write
// can only have changed the delegation bucket, and FMS comes from an external sheet
// that isn't re-read on every task write.
function addDaysKeyUtc(dateKey, days) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}
__name(addDaysKeyUtc, "addDaysKeyUtc");
function currentMisWeekPeriod(anchorKey) {
  const todayKey = anchorKey || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const [y, m, d] = todayKey.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
  const daysSinceWednesday = (day - 3 + 7) % 7;
  const weekStart = addDaysKeyUtc(todayKey, -daysSinceWednesday);
  const weekEnd = addDaysKeyUtc(weekStart, 6);
  const year = Number(weekStart.slice(0, 4));
  const jan1 = `${year}-01-01`;
  const jan1Dow = new Date(Date.UTC(year, 0, 1, 12, 0, 0)).getUTCDay();
  const firstWeekStart = addDaysKeyUtc(jan1, -((jan1Dow - 3 + 7) % 7));
  const weekNumber = Math.floor((Date.UTC(...weekStart.split("-").map(Number).map((v, i) => i === 1 ? v - 1 : v)) - Date.UTC(...firstWeekStart.split("-").map(Number).map((v, i) => i === 1 ? v - 1 : v))) / (7 * 86400000)) + 1;
  const weekEndDate = new Date(Date.UTC(...weekEnd.split("-").map(Number).map((v, i) => i === 1 ? v - 1 : v), 12));
  const monthName = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", month: "long" }).format(weekEndDate);
  return { weekKey: `${year}-W${String(weekNumber).padStart(2, "0")}`, weekStart, weekEnd, weekNumber, monthName, year: Number(weekEnd.slice(0, 4)) };
}
__name(currentMisWeekPeriod, "currentMisWeekPeriod");
function gapPercentCalc(done, planned) {
  if (!Number.isFinite(done) || !Number.isFinite(planned) || planned <= 0) return null;
  const value = done / planned * 100 - 100;
  return Math.round(value * 100) / 100;
}
__name(gapPercentCalc, "gapPercentCalc");
function creditedDone(done, onTime) {
  return onTime + Math.max(0, done - onTime) * 0.5;
}
function misWeekForDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  const key = new Date(parsed.getTime() + 19800000).toISOString().slice(0, 10);
  const week = currentMisWeekPeriod(key);
  const current = currentMisWeekPeriod();
  return { ...week, isCurrent: week.weekStart === current.weekStart };
}
function taskMisDate(row) {
  // start_date only records when the assignee began work, not a due date — it must
  // never stand in for a missing deadline when deciding which MIS week a task belongs to.
  return row && (row.delayed_date || row.end_date);
}
async function refreshDelegationMisSnapshot(env, uid, targetWeek) {
  if (!uid) return;
  try {
    const week = targetWeek || currentMisWeekPeriod();
    const final = "date(COALESCE(NULLIF(t.delayed_date,''),NULLIF(t.end_date,'')),'+5 hours','+30 minutes')";
    const completedIst = "date(NULLIF(t.completed_at,''),'+5 hours','+30 minutes')";
    // A revised (delayed_date) due date takes priority — a task delivered on or before
    // its latest approved due date is on time, even if that date was extended at some point.
    const dueIst = "date(COALESCE(NULLIF(t.delayed_date,''),NULLIF(t.end_date,'')),'+5 hours','+30 minutes')";
    const done = "t.status IN ('Completed','Verified','Shifted (Completed)','Shifted (Verified)')";
    const late = `(${completedIst} IS NOT NULL AND ${dueIst} IS NOT NULL AND ${completedIst}>${dueIst})`;
    const row = await env.DB.prepare(
      `SELECT COALESCE(NULLIF(u.name,''),t.assigned_to_name) AS name,COALESCE(NULLIF(u.department,''),t.department) AS department,u.wa_number AS waNumber,
        COUNT(*) AS planned,SUM(CASE WHEN ${done} THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN ${done} AND NOT ${late} THEN 1 ELSE 0 END) AS onTime
       FROM tasks_current t LEFT JOIN users u ON u.uid=t.assigned_to
       WHERE t.assigned_to=? AND t.status NOT LIKE 'Shifted%' AND LOWER(COALESCE(t.category,'')) NOT IN ('daily','weekly','monthly') AND ${final}>=? AND ${final}<=?
       GROUP BY t.assigned_to`
    ).bind(uid, week.weekStart, week.weekEnd).first();
    const name = row?.name || (await env.DB.prepare("SELECT name FROM users WHERE uid=?").bind(uid).first())?.name || uid;
    const delegation = { planned: Number(row?.planned || 0), done: Number(row?.done || 0), onTime: Number(row?.onTime || 0) };
    const id = `${week.weekKey}_${normalizePersonName(name).replace(/\s+/g, "-") || "unknown"}`;
    const existing = await env.DB.prepare("SELECT checklist_json, delegation_json, fms_json FROM mis_weekly WHERE id=?").bind(id).first();
    // Closed weeks are snapshots: only revise a row that was already published.
    if (targetWeek && !targetWeek.isCurrent && !existing) return;
    if (!existing && delegation.planned === 0) return;
    const previousDelegation = existing?.delegation_json ? JSON.parse(existing.delegation_json) : null;
    if (previousDelegation && ['planned','done','onTime'].every(field => Number(previousDelegation[field] || 0) === delegation[field])) return;
    const emptyBucket = { planned: 0, done: 0, onTime: 0 };
    const checklist = existing?.checklist_json ? JSON.parse(existing.checklist_json) : emptyBucket;
    if (Array.isArray(checklist.parameters)) checklist.parameters = checklist.parameters.map(param =>
      param.id === 'delegation' ? { ...param, ...delegation, gapPercent: gapPercentCalc(creditedDone(delegation.done, delegation.onTime), delegation.planned) } : param);
    if (targetWeek && !targetWeek.isCurrent) checklist.correctedAt = nowIso();
    const fms = existing?.fms_json ? JSON.parse(existing.fms_json) : emptyBucket;
    const totalPlanned = checklist.planned + delegation.planned + fms.planned;
    const totalDone = checklist.done + delegation.done + fms.done;
    const totalOnTime = checklist.onTime + delegation.onTime + fms.onTime;
    const gapPercent = gapPercentCalc(creditedDone(totalDone, totalOnTime), totalPlanned);
    const onTimeGapPercent = gapPercentCalc(totalOnTime, totalDone);
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO mis_weekly (
        id, uid, name, department, wa_number,
        checklist_json, delegation_json, fms_json,
        planned, done, on_time, gap_percent, gap_decimal, on_time_gap_percent,
        week_key, week_start, week_end, week_number, month_name, year, combined_week,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        uid = excluded.uid, name = excluded.name, department = excluded.department, wa_number = excluded.wa_number,
        checklist_json = excluded.checklist_json,
        delegation_json = excluded.delegation_json,
        planned = excluded.planned, done = excluded.done, on_time = excluded.on_time,
        gap_percent = excluded.gap_percent, gap_decimal = excluded.gap_decimal, on_time_gap_percent = excluded.on_time_gap_percent,
        updated_at = excluded.updated_at`
    ).bind(
      id, uid, name, row?.department || "", row?.waNumber || "",
      JSON.stringify(checklist), JSON.stringify(delegation), JSON.stringify(fms),
      totalPlanned, totalDone, totalOnTime,
      gapPercent, gapPercent == null ? null : gapPercent / 100, onTimeGapPercent,
      week.weekKey, week.weekStart, week.weekEnd, week.weekNumber, week.monthName, week.year,
      `${week.weekStart} - ${week.weekEnd}`,
      now, now
    ).run();
  } catch (err) {
    console.error("refreshDelegationMisSnapshot failed:", err?.message || err);
  }
}
__name(refreshDelegationMisSnapshot, "refreshDelegationMisSnapshot");
async function refreshDelegationForTaskChange(env, before, after) {
  const targets = new Map();
  for (const row of [before, after]) {
    if (!row?.assigned_to || ["daily", "weekly", "monthly"].includes(String(row.category || "").toLowerCase())) continue;
    const week = misWeekForDate(taskMisDate(row));
    if (week && !week.isCurrent) targets.set(`${row.assigned_to}:${week.weekStart}`, { uid: row.assigned_to, week });
    targets.set(`${row.assigned_to}:current`, { uid: row.assigned_to, week: null });
  }
  for (const { uid, week } of targets.values()) await refreshDelegationMisSnapshot(env, uid, week);
}
__name(refreshDelegationForTaskChange, "refreshDelegationForTaskChange");
// This is a best-effort cache refresh for the MIS monthly/weekly snapshot — never let
// a failure here (malformed stored JSON, a transient D1 hiccup, etc.) bubble up and
// fail the real action (completing a checklist item) that already committed before
// this runs. A stale snapshot self-corrects on the next successful refresh; an
// unhandled throw here previously surfaced as "Cloudflare API request failed" on an
// action that had, in fact, already succeeded.
async function refreshChecklistMisSnapshot(env, periodRow) {
  try {
    await refreshChecklistMisSnapshotInner(env, periodRow);
  } catch (err) {
    console.error('[refreshChecklistMisSnapshot] best-effort snapshot refresh failed:', err?.message || err);
  }
}
async function refreshChecklistMisSnapshotInner(env, periodRow) {
  const uid = String(periodRow.assigned_to || "");
  const name = String(periodRow.assigned_to_name || "").trim();
  if (!uid && !name) return;

  // Refresh only an existing monthly snapshot; keep delegation/FMS values as saved.
  const monthKey = String(periodRow?.due_date || periodRow?.period_key || '').slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(monthKey)) {
    // The table is lazily initialized by the MIS endpoints; initialize safely before querying it here.
    await ensureMisMonthlyTable(env);
    let monthly = uid
      ? await env.DB.prepare("SELECT * FROM mis_monthly WHERE month_key=? AND uid=? LIMIT 1").bind(monthKey, uid).first()
      : null;
    if (!monthly && name) {
      // Name fallback is only for legacy snapshots without a UID, never another UID with the same display name.
      monthly = await env.DB.prepare("SELECT * FROM mis_monthly WHERE month_key=? AND (uid IS NULL OR uid='') AND LOWER(name)=LOWER(?) LIMIT 1")
        .bind(monthKey, name).first();
    }
    if (monthly) {
      const monthStart = String(monthly.month_start || `${monthKey}-01`);
      const monthEnd = String(monthly.month_end || '');
      const monthlyRows = monthEnd ? await env.DB.prepare(`SELECT category,COUNT(*) AS planned,
        SUM(CASE WHEN status IN ('Completed','Verified') THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN status IN ('Completed','Verified') AND COALESCE(is_on_time,1)=1 THEN 1 ELSE 0 END) AS onTime
        FROM recurring_period_rows WHERE is_deleted=0 AND status NOT IN ('Deleted','Dead')
          AND due_date>=? AND due_date<=? AND ((assigned_to=? AND ?!='') OR (COALESCE(assigned_to,'')='' AND TRIM(LOWER(assigned_to_name))=LOWER(?) AND ?!=''))
        GROUP BY category`).bind(monthStart, monthEnd, uid, uid, name, name).all() : { results: [] };
      const byCategory = new Map((monthlyRows.results || []).map(row => [String(row.category || '').toLowerCase(), {
        planned: Number(row.planned || 0), done: Number(row.done || 0), onTime: Number(row.onTime || 0),
      }]));
      const savedChecklist = JSON.parse(monthly.checklist_json || '{"planned":0,"done":0,"onTime":0}');
      const monthlyChecklist = { planned: 0, done: 0, onTime: 0 };
      if (Array.isArray(savedChecklist.parameters)) {
        monthlyChecklist.parameters = savedChecklist.parameters.map(param => {
          const id = String(param.id || '').toLowerCase();
          const bucket = id === 'daily' ? byCategory.get('daily')
            : id === 'weekly' ? ['weekly', 'monthly'].reduce((sum, category) => {
              const part = byCategory.get(category) || { planned: 0, done: 0, onTime: 0 };
              for (const field of ['planned', 'done', 'onTime']) sum[field] += part[field];
              return sum;
            }, { planned: 0, done: 0, onTime: 0 })
            : null;
          if (!bucket) return param;
          for (const field of ['planned', 'done', 'onTime']) monthlyChecklist[field] += bucket[field];
          return { ...param, ...bucket, gapPercent: gapPercentCalc(creditedDone(bucket.done, bucket.onTime), bucket.planned) };
        });
      } else {
        for (const category of ['daily', 'weekly', 'monthly']) {
          const bucket = byCategory.get(category);
          if (!bucket) continue;
          for (const field of ['planned', 'done', 'onTime']) monthlyChecklist[field] += bucket[field];
        }
      }
      if (monthlyChecklist.planned !== Number(savedChecklist.planned || 0)
          || monthlyChecklist.done !== Number(savedChecklist.done || 0)
          || monthlyChecklist.onTime !== Number(savedChecklist.onTime || 0)) {
        monthlyChecklist.correctedAt = nowIso();
        const delegation = JSON.parse(monthly.delegation_json || '{"planned":0,"done":0,"onTime":0}');
        const fms = JSON.parse(monthly.fms_json || '{"planned":0,"done":0,"onTime":0}');
        const planned = monthlyChecklist.planned + Number(delegation.planned || 0) + Number(fms.planned || 0);
        const done = monthlyChecklist.done + Number(delegation.done || 0) + Number(fms.done || 0);
        const onTime = monthlyChecklist.onTime + Number(delegation.onTime || 0) + Number(fms.onTime || 0);
        const gap = gapPercentCalc(creditedDone(done, onTime), planned);
        await env.DB.prepare(`UPDATE mis_monthly SET checklist_json=?,planned=?,done=?,on_time=?,gap_percent=?,gap_decimal=?,on_time_gap_percent=?,updated_at=? WHERE id=?`)
          .bind(JSON.stringify(monthlyChecklist), planned, done, onTime, gap, gap == null ? null : gap / 100,
            gapPercentCalc(onTime, done), nowIso(), monthly.id).run();
      }
    }
  }

  // Weekly snapshots are frozen once a week closes; current-week scores are computed live.
  const week = misWeekForDate(periodRow?.due_date || periodRow?.period_key);
  if (!week || week.isCurrent) return;
  const id = `${week.weekKey}_${normalizePersonName(name).replace(/\s+/g, "-") || "unknown"}`;
  const existing = await env.DB.prepare("SELECT * FROM mis_weekly WHERE week_start=? AND (uid=? OR id=?) LIMIT 1")
    .bind(week.weekStart, uid, id).first();
  if (!existing) return;
  const rows = await env.DB.prepare(`SELECT category,COUNT(*) AS planned,
    SUM(CASE WHEN status IN ('Completed','Verified') THEN 1 ELSE 0 END) AS done,
    SUM(CASE WHEN status IN ('Completed','Verified') AND COALESCE(is_on_time,1)=1 THEN 1 ELSE 0 END) AS onTime
    FROM recurring_period_rows WHERE id IN (
      SELECT id FROM recurring_period_rows WHERE is_deleted=0 AND status NOT IN ('Deleted','Dead') AND due_date>=? AND due_date<=? AND assigned_to=? AND ?!=''
      UNION SELECT id FROM recurring_period_rows WHERE is_deleted=0 AND status NOT IN ('Deleted','Dead') AND due_date>=? AND due_date<=? AND TRIM(LOWER(assigned_to_name))=LOWER(?) AND ?!=''
    ) GROUP BY category`).bind(week.weekStart, week.weekEnd, uid, uid, week.weekStart, week.weekEnd, name, name).all();
  const checklist = { planned: 0, done: 0, onTime: 0 };
  const byCategory = { daily: { planned: 0, done: 0, onTime: 0 }, weekly: { planned: 0, done: 0, onTime: 0 } };
  for (const row of rows.results || []) {
    const bucket = String(row.category || '').toLowerCase() === 'daily' ? byCategory.daily : byCategory.weekly;
    for (const field of ['planned','done','onTime']) {
      const value = Number(row[field] || 0);
      checklist[field] += value;
      bucket[field] += value;
    }
  }
  const old = JSON.parse(existing.checklist_json || '{"planned":0,"done":0,"onTime":0}');
  if (Array.isArray(old.parameters)) checklist.parameters = old.parameters.map(param => {
    const bucket = byCategory[param.id];
    return bucket ? { ...param, ...bucket, gapPercent: gapPercentCalc(creditedDone(bucket.done, bucket.onTime), bucket.planned) } : param;
  });
  if (checklist.planned === Number(old.planned || 0) && checklist.done === Number(old.done || 0) && checklist.onTime === Number(old.onTime || 0)
      && JSON.stringify(checklist.parameters || []) === JSON.stringify(old.parameters || [])) return;
  checklist.correctedAt = nowIso();
  const delegation = JSON.parse(existing.delegation_json || '{"planned":0,"done":0,"onTime":0}');
  const fms = JSON.parse(existing.fms_json || '{"planned":0,"done":0,"onTime":0}');
  const planned = checklist.planned + Number(delegation.planned || 0) + Number(fms.planned || 0);
  const done = checklist.done + Number(delegation.done || 0) + Number(fms.done || 0);
  const onTime = checklist.onTime + Number(delegation.onTime || 0) + Number(fms.onTime || 0);
  const gap = gapPercentCalc(creditedDone(done, onTime), planned);
  await env.DB.prepare(`UPDATE mis_weekly SET checklist_json=?,planned=?,done=?,on_time=?,gap_percent=?,gap_decimal=?,on_time_gap_percent=?,updated_at=? WHERE id=?`)
    .bind(JSON.stringify(checklist), planned, done, onTime, gap, gap == null ? null : gap / 100, gapPercentCalc(onTime, done), nowIso(), existing.id).run();
}
__name(refreshChecklistMisSnapshot, "refreshChecklistMisSnapshot");
async function routeTasks(req, env, url) {
  if (url.pathname === "/tasks" && req.method === "GET") {
    const scope = url.searchParams.get("scope") || "all";
    const uid = url.searchParams.get("uid");
    const status = url.searchParams.get("status");
    const department = url.searchParams.get("department");
    const limitParam = url.searchParams.get("limit");
    const limit = Math.min(Math.max(Number(limitParam) || 100, 1), 100);
    const clauses = [];
    const binds = [];
    if (scope === "mine" && uid) {
      clauses.push("assigned_to = ?");
      binds.push(uid);
    }
    if (scope === "handoff" && uid) {
      clauses.push("handoff_uid = ?");
      binds.push(uid);
    }
    if (url.searchParams.get("excludeRecurring") === "true") {
      clauses.push("LOWER(COALESCE(category,'')) NOT IN ('daily','weekly','monthly')");
    }
    if (status) {
      if (status === "open") {
        const placeholders = ACTIVE_STATUSES.map(() => "?").join(",");
        clauses.push(`status IN (${placeholders})`);
        binds.push(...ACTIVE_STATUSES);
      } else if (status === "Completed") {
        clauses.push("status IN ('Completed', 'Verified')");
      } else if (status !== "all") {
        clauses.push("status = ?");
        binds.push(status);
      }
    } else if (url.searchParams.get("includeCompleted") !== "true") {
      // By default when fetching tasks, ONLY fetch open tasks (saves quota and only loads active tasks)
      const placeholders = ACTIVE_STATUSES.map(() => "?").join(",");
      clauses.push(`status IN (${placeholders})`);
      binds.push(...ACTIVE_STATUSES);
    }
    if (department) {
      clauses.push("department = ?");
      binds.push(department);
    }
    clauses.push("status!='Deleted'");
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limitClause = "LIMIT ?";
    const orderClause = status === "Completed" ? "ORDER BY COALESCE(completed_at, updated_at, created_at) DESC, created_at DESC, task_id DESC" : "ORDER BY created_at DESC, task_id DESC";
    const rows = await env.DB.prepare(`SELECT * FROM tasks_current ${where} ${orderClause} ${limitClause}`).bind(...binds, limit).all();
    return json({ success: true, data: rows.results.map(taskFromRow) });
  }
  if (url.pathname === "/tasks/active" && req.method === "GET") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 100, 1), 1000);
    const placeholders = ACTIVE_STATUSES.map(() => "?").join(",");
    const rows = await env.DB.prepare(`SELECT * FROM tasks_current WHERE status IN (${placeholders}) ORDER BY created_at DESC, task_id DESC LIMIT ?`).bind(...ACTIVE_STATUSES, limit).all();
    return json({ success: true, data: rows.results.map(taskFromRow) });
  }
  if (url.pathname === "/tasks/overdue" && req.method === "GET") {
    const now = nowIso();
    const rows = await env.DB.prepare("SELECT * FROM tasks_current WHERE status IN ('Pending Accept', 'In Progress') AND end_date IS NOT NULL AND end_date < ? ORDER BY end_date ASC LIMIT 100").bind(now).all();
    return json({ success: true, data: rows.results.map(taskFromRow) });
  }
  if (url.pathname === "/tasks/due-within" && req.method === "GET") {
    const hours = Math.min(Math.max(Number(url.searchParams.get("hours") || 24), 1), 720);
    const from = nowIso();
    const to = new Date(Date.now() + hours * 60 * 60 * 1e3).toISOString();
    const rows = await env.DB.prepare("SELECT * FROM tasks_current WHERE status IN ('Pending Accept', 'In Progress') AND end_date IS NOT NULL AND end_date >= ? AND end_date <= ? ORDER BY end_date ASC LIMIT 100").bind(from, to).all();
    return json({ success: true, data: rows.results.map(taskFromRow) });
  }
  if (url.pathname === "/tasks/by-ids" && req.method === "GET") {
    const ids = [...new Set(url.searchParams.getAll("id").filter(Boolean))].slice(0, 100);
    if (!ids.length) return json({ success: true, data: [] });
    const rows = await env.DB.prepare(`SELECT * FROM tasks_current WHERE status!='Deleted' AND task_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
    return json({ success: true, data: rows.results.map(taskFromRow) });
  }
  if (url.pathname === "/tasks/calendar" && req.method === "GET") {
    const department = url.searchParams.get("department") || "";
    const month = url.searchParams.get("month") || "";
    if (!department || !/^\d{4}-\d{2}$/.test(month)) return json({ success: false, error: "Department and month are required" }, { status: 400 });
    const start = `${month}-01`;
    const next = new Date(`${start}T00:00:00.000Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const end = next.toISOString().slice(0, 10);
    const rows = await env.DB.prepare("SELECT * FROM tasks_current WHERE status!='Deleted' AND department=? AND ((delayed_date>=? AND delayed_date<?) OR ((delayed_date IS NULL OR delayed_date='') AND end_date>=? AND end_date<?)) ORDER BY COALESCE(delayed_date,end_date),task_id LIMIT 150").bind(department,start,end,start,end).all();
    return json({ success: true, data: rows.results.map(taskFromRow) });
  }
  if (url.pathname === "/tasks/next-id" && req.method === "GET") {
    const taskId = await nextTaskId(env);
    return json({ success: true, taskId });
  }
  if (url.pathname.startsWith("/tasks/") && req.method === "GET") {
    const id = decodeURIComponent(url.pathname.slice("/tasks/".length));
    const task = taskFromRow(await env.DB.prepare("SELECT * FROM tasks_current WHERE task_id = ? LIMIT 1").bind(id).first());
    return task && task.status !== 'Deleted' ? json({ success: true, data: task }) : json({ success: false, error: "Not found" }, { status: 404 });
  }
  if (url.pathname === "/tasks" && req.method === "POST") {
    try {
      const data = await body(req);
      let creator = data.creatorFallback || null;
      let ideaLink = null;
      if (data.ideaId != null) {
        const ideaId = String(data.ideaId);
        const personIndex = data.ideaPersonIndex;
        if (!/^IDEA-\d+$/.test(ideaId) || !Number.isInteger(personIndex) || personIndex < 0) {
          return json({ success: false, error: 'Invalid idea task reference' }, { status: 400 });
        }
        const idea = await env.DB.prepare('SELECT status, people_json FROM ideas WHERE id=?').bind(ideaId).first();
        if (!idea || idea.status !== 'Open') return json({ success: false, error: 'Idea is unavailable' }, { status: 409 });
        const people = JSON.parse(idea.people_json || '[]');
        const person = people[personIndex];
        if (!person || person.taskCreated) return json({ success: false, error: 'Idea person already has a task or is unavailable' }, { status: 409 });
        await env.DB.prepare(`CREATE TABLE IF NOT EXISTS idea_task_links (idea_id TEXT NOT NULL, person_key TEXT NOT NULL, person_index INTEGER NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY (idea_id, person_key))`).run();
        await env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS idea_task_link_current_person BEFORE INSERT ON idea_task_links BEGIN
          SELECT CASE WHEN NOT EXISTS (
            SELECT 1 FROM ideas WHERE id=NEW.idea_id AND status='Open'
              AND COALESCE(json_extract(people_json, '$[' || NEW.person_index || '].uid'),
                json_extract(people_json, '$[' || NEW.person_index || '].wa'), 'index:' || NEW.person_index)=NEW.person_key
              AND COALESCE(json_extract(people_json, '$[' || NEW.person_index || '].taskCreated'), 0)=0
          ) THEN RAISE(ABORT, 'Idea person changed or already has a task') END;
        END`).run();
        ideaLink = { ideaId, personIndex, personKey: person.uid || person.wa || `index:${personIndex}`, people, originalJson: idea.people_json };
      }
      let assignee = data.assigneeFallback || null;
      let handoff = data.handoffFallback || null;

      // Only query users table for any participant not already resolved & verified by the caller
      const missingUids = [];
      if (!creator && data.creatorUid) missingUids.push(data.creatorUid);
      if (!assignee && data.assignedTo) missingUids.push(data.assignedTo);
      if (!handoff && data.handoffUid) missingUids.push(data.handoffUid);
      const uniqueMissing = [...new Set(missingUids)];
      if (uniqueMissing.length > 0) {
        const placeholders = uniqueMissing.map(() => "?").join(",");
        const userRows = await env.DB.prepare(`SELECT * FROM users WHERE uid IN (${placeholders})`).bind(...uniqueMissing).all();
        const byUid = new Map((userRows.results || []).map(r => [r.uid, userFromRow(r)]));
        if (!creator && data.creatorUid) creator = byUid.get(data.creatorUid) || null;
        if (!assignee && data.assignedTo) assignee = byUid.get(data.assignedTo) || null;
        if (!handoff && data.handoffUid) handoff = byUid.get(data.handoffUid) || null;
      }

      if (!assignee || assignee.isActive === false) return json({ success: false, error: "Selected assignee was not found among active users" }, { status: 400 });
      if (!handoff || handoff.isActive === false) return json({ success: false, error: "Selected checker was not found among active users" }, { status: 400 });
      const assigneeUid = assignee.uid;
      const assigneeName = assignee.name;
      const assigneeWa = assignee.waNumber || "";
      const assigneeDept = assignee.department || "";

      const creatorUid = creator?.uid || data.creatorUid || "admin";
      const creatorName = creator?.name || data.creatorFallback?.name || "Admin";

      const handoffUid = handoff.uid;
      const handoffName = handoff.name;
      const handoffWa = handoff.waNumber || "";

      const taskId = await nextTaskId(env);
      const now = nowIso();
      const startDateVal = data.startDate && String(data.startDate).trim() ? data.startDate : null;
      const endDateVal = data.endDate && String(data.endDate).trim() ? data.endDate : null;
      const createdAt = data.createdAt || now;
      const pf = periodFields(endDateVal || startDateVal || now);
      const status = data.skipAcceptance ? "In Progress" : data.status || "Pending Accept";

      await ensureTaskCountsTable(env).catch(() => {});

      const batchStmts = [
        env.DB.prepare(
          `INSERT INTO tasks_current (task_id, description, assigned_to, assigned_to_name, assigned_to_wa, created_by, created_by_name, handoff_uid, handoff_name, handoff_wa, category, priority, status, department, start_date, end_date, delayed_date, delay_reason, revision_status, notes, accepted_at, completed_at, verified_at, created_at, updated_at, day_key, month_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'none', ?, ?, NULL, NULL, ?, ?, ?, ?)`
        ).bind(taskId, data.description || "", assigneeUid, assigneeName, assigneeWa, creatorUid, creatorName, handoffUid, handoffName, handoffWa, data.category || "One Time", data.priority || "Medium", status, assigneeDept, startDateVal, endDateVal, data.notes || null, data.skipAcceptance ? now : null, createdAt, now, pf.dayKey, pf.monthKey),
        env.DB.prepare(
          "INSERT INTO logs (id, type, task_id, uid, message, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(randomId("log_"), "TASK_CREATED", taskId, creatorUid, `Task ${taskId} created`, "{}", now),
        env.DB.prepare(
          `INSERT INTO task_counts_summary (assigned_to, department, status, count)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(assigned_to, department, status) DO UPDATE SET count = count + 1`
        ).bind(assigneeUid, assigneeDept, status),
      ];

      if (ideaLink) {
        ideaLink.people[ideaLink.personIndex] = { ...ideaLink.people[ideaLink.personIndex], taskCreated: true, linkedTaskId: taskId };
        batchStmts.push(
          env.DB.prepare('INSERT INTO idea_task_links (idea_id, person_key, person_index, task_id) VALUES (?, ?, ?, ?)')
            .bind(ideaLink.ideaId, ideaLink.personKey, ideaLink.personIndex, taskId),
          env.DB.prepare('UPDATE ideas SET people_json=?, updated_at=? WHERE id=? AND people_json=? AND status=\'Open\'')
            .bind(JSON.stringify(ideaLink.people), now, ideaLink.ideaId, ideaLink.originalJson),
        );
      }

      if (data.incrementAssignedScore) {
        batchStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO scores (uid, name, department, wa_number, tasks_assigned, tasks_completed, on_time_count, late_count, monthly_score, last_updated)
             VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, ?)`
          ).bind(assigneeUid, assigneeName, assigneeDept, assigneeWa, now),
          env.DB.prepare(
            `UPDATE scores
             SET tasks_assigned = tasks_assigned + 1,
                 monthly_score = CASE
                   WHEN tasks_assigned + 1 > 0 THEN MIN(100,MAX(0,ROUND(((on_time_count + 0.5 * late_count) * 100.0) / (tasks_assigned + 1))))
                   ELSE 0
                 END,
                 last_updated = ?
             WHERE uid = ?`
          ).bind(now, assigneeUid),
        );
      }

      await env.DB.batch(batchStmts);

      if (!["daily", "weekly", "monthly"].includes(String(data.category || "One Time").toLowerCase())) {
        await refreshDelegationForTaskChange(env, null, {
          assigned_to: assigneeUid, category: data.category || "One Time",
          start_date: startDateVal, end_date: endDateVal
        }).catch(() => {});
      }

      // Return constructed task in memory without requiring an extra DB SELECT read (saves quota and works even if read limits are hit)
      const createdTask = {
        taskId,
        description: data.description || "",
        assignedTo: assigneeUid,
        assignedToName: assigneeName,
        assignedToWa: assigneeWa,
        createdBy: creatorUid,
        createdByName: creatorName,
        handoffUid,
        handoffName,
        handoffWa,
        category: data.category || "One Time",
        priority: data.priority || "Medium",
        status,
        department: assigneeDept,
        startDate: startDateVal,
        endDate: endDateVal,
        delayedDate: null,
        delayReason: null,
        revisionStatus: "none",
        notes: data.notes || null,
        acceptedAt: data.skipAcceptance ? now : null,
        completedAt: null,
        verifiedAt: null,
        createdAt,
        updatedAt: now,
        dayKey: pf.dayKey,
        monthKey: pf.monthKey,
      };
      return json({ success: true, data: createdTask }, { status: 201 });
    } catch (err) {
      console.error("POST /tasks worker error:", err);
      return json({ success: false, error: err.message || String(err) }, { status: 500 });
    }
  }
  if (url.pathname === "/sheet-sync/candidates" && req.method === "GET") {
    const kind = url.searchParams.get("kind") || "delegation";
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 1000, 1), 1000);
    const after = url.searchParams.get("after") || "";

    if (kind === "delegation") {
      const open = ["Pending", "Pending Accept", "In Progress", "Delay Requested", "Overdue"];
      const placeholders = open.map(() => "?").join(",");
      const clauses = [
        `LOWER(COALESCE(category,'One Time')) NOT IN ('daily', 'weekly', 'monthly')`,
        `status IN (${placeholders})`
      ];
      const binds = [...open];
      if (after) {
        clauses.push("task_id > ?");
        binds.push(after);
      }
      binds.push(limit);
      const rows = await env.DB.prepare(
        `SELECT task_id, description, assigned_to, assigned_to_name, status, end_date, delayed_date, updated_at
         FROM tasks_current
         WHERE ${clauses.join(" AND ")}
         ORDER BY task_id ASC
         LIMIT ?`
      ).bind(...binds).all();
      return json({ success: true, data: rows.results || [] });
    }

    if (kind === "recurring-period") {
      const open = ["Pending", "Pending Accept", "In Progress", "Delay Requested", "Overdue"];
      const placeholders = open.map(() => "?").join(",");
      const clauses = [
        "is_deleted = 0",
        `status IN (${placeholders})`
      ];
      const binds = [...open];
      if (after) {
        clauses.push("id > ?");
        binds.push(after);
      }
      binds.push(limit);
      const rows = await env.DB.prepare(
        `SELECT id, template_id, period_key, category, title, description, assigned_to, assigned_to_name, department, due_date, status, updated_at
         FROM recurring_period_rows
         WHERE ${clauses.join(" AND ")}
         ORDER BY id ASC
         LIMIT ?`
      ).bind(...binds).all();
      return json({ success: true, data: rows.results || [] });
    }

    if (kind === "recurring-legacy") {
      const open = ["Pending", "Pending Accept", "In Progress", "Delay Requested", "Overdue"];
      const placeholders = open.map(() => "?").join(",");
      const clauses = [
        `LOWER(category) IN ('daily', 'weekly', 'monthly')`,
        `status IN (${placeholders})`
      ];
      const binds = [...open];
      if (after) {
        clauses.push("task_id > ?");
        binds.push(after);
      }
      binds.push(limit);
      const rows = await env.DB.prepare(
        `SELECT task_id, description, assigned_to, assigned_to_name, department, category, status, end_date, start_date, updated_at
         FROM tasks_current
         WHERE ${clauses.join(" AND ")}
         ORDER BY task_id ASC
         LIMIT ?`
      ).bind(...binds).all();
      return json({ success: true, data: rows.results || [] });
    }

    return json({ success: true, data: [] });
  }
  if (url.pathname === "/sheet-sync/recurring-history" && req.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT DISTINCT category, assigned_to_name, title, description
       FROM recurring_period_rows
       WHERE is_deleted = 0
       LIMIT 5000`
    ).all();
    return json({ success: true, data: rows.results || [] });
  }
  if (url.pathname === "/sheet-sync/delegation-batch" && req.method === "PATCH") {
    const data = await body(req);
    const items = data.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > 25 || items.some(item =>
      !item || typeof item.taskId !== "string" || !item.taskId ||
      typeof item.assignedTo !== "string" || !item.assignedTo ||
      typeof item.expectedUpdatedAt !== "string" ||
      (item.status !== undefined && !["Completed", "Verified", "Dead"].includes(item.status)) ||
      (item.endDate !== undefined && !/^\d{4}-\d{2}-\d{2}T12:00:00\+05:30$/.test(item.endDate)) ||
      (item.status === undefined && item.endDate === undefined)
    )) return json({ success: false, error: "Invalid delegation sync batch" }, { status: 400 });
    const open = new Set(["Pending", "Pending Accept", "In Progress", "Delay Requested", "Overdue"]);
    const affectedUsers = new Set();
    let updated = 0, skipped = 0;
    const changedTasks = [];
    // Fetch all referenced tasks in one round trip instead of one SELECT per item.
    const taskIds = [...new Set(items.map(item => item.taskId))];
    const existingRows = await env.DB.prepare(
      `SELECT * FROM tasks_current WHERE task_id IN (${taskIds.map(() => "?").join(",")})`
    ).bind(...taskIds).all();
    const existingById = new Map((existingRows.results || []).map(row => [row.task_id, row]));
    const now = nowIso();
    const pending = [];
    for (const item of items) {
      const existing = existingById.get(item.taskId);
      if (!existing || !open.has(existing.status) || existing.assigned_to !== item.assignedTo ||
          ["daily", "weekly", "monthly"].includes(String(existing.category || "").toLowerCase()) ||
          String(existing.updated_at || "") !== item.expectedUpdatedAt) { skipped++; continue; }
      const nextStatus = item.status || existing.status;
      const nextEndDate = item.endDate || existing.end_date;
      if (nextStatus === existing.status && nextEndDate === existing.end_date) { skipped++; continue; }
      const period = item.endDate ? periodFields(item.endDate) : { dayKey: existing.day_key, monthKey: existing.month_key };
      const completed = nextStatus === "Completed" || nextStatus === "Verified";
      const completedAt = completed ? (existing.completed_at || now) : existing.completed_at;
      const verifiedAt = nextStatus === "Verified" ? (existing.verified_at || now) : existing.verified_at;
      const acceptedAt = completed ? (existing.accepted_at || now) : existing.accepted_at;
      pending.push({ item, existing, nextStatus, nextEndDate, completed, completedAt, verifiedAt, acceptedAt, period });
    }
    // Run all the per-item optimistic-concurrency UPDATEs in a single batched round trip.
    const batchResults = pending.length
      ? await env.DB.batch(pending.map(p => env.DB.prepare(
          "UPDATE tasks_current SET status=?,end_date=?,completed_at=?,verified_at=?,accepted_at=?,day_key=?,month_key=?,updated_at=? WHERE task_id=? AND status=? AND COALESCE(updated_at,'')=?"
        ).bind(p.nextStatus, p.nextEndDate, p.completedAt, p.verifiedAt, p.acceptedAt, p.period.dayKey, p.period.monthKey, now, p.item.taskId, p.existing.status, p.item.expectedUpdatedAt)))
      : [];
    for (let i = 0; i < pending.length; i++) {
      const p = pending[i];
      const { existing, nextStatus, nextEndDate, completed } = p;
      if (!batchResults[i]?.meta?.changes) { skipped++; continue; }
      updated++;
      if (nextStatus !== existing.status) await adjustTaskCount(env, existing, { ...existing, status: nextStatus });
      if (existing.assigned_to && completed && existing.status !== "Completed" && existing.status !== "Verified") {
        const todayStr = getIstDateParts().dateStr;
        const dueStr = (existing.delayed_date || existing.end_date || "").slice(0, 10);
        const onTime = !dueStr || todayStr <= dueStr;
        await env.DB.prepare(
          `UPDATE scores
           SET tasks_completed = tasks_completed + 1,
               on_time_count = on_time_count + ?,
               late_count = late_count + ?,
               monthly_score = CASE WHEN tasks_assigned > 0 THEN MIN(100,MAX(0,ROUND(((on_time_count + ? + 0.5 * (late_count + ?)) * 100.0) / tasks_assigned))) ELSE 0 END,
               last_updated = ?
           WHERE uid = ?`
        ).bind(onTime ? 1 : 0, onTime ? 0 : 1, onTime ? 1 : 0, onTime ? 0 : 1, now, existing.assigned_to).run().catch(() => {});
      }
      if (existing.assigned_to) affectedUsers.add(existing.assigned_to);
      changedTasks.push([existing, { ...existing, status: nextStatus, end_date: nextEndDate }]);
    }
    for (const uid of affectedUsers) await refreshDelegationMisSnapshot(env, uid);
    const closedTargets = new Map();
    for (const pair of changedTasks) for (const row of pair) {
      const week = misWeekForDate(taskMisDate(row));
      if (week && !week.isCurrent && row.assigned_to) closedTargets.set(`${row.assigned_to}:${week.weekStart}`, { uid: row.assigned_to, week });
    }
    for (const { uid, week } of closedTargets.values()) await refreshDelegationMisSnapshot(env, uid, week);
    return json({ success: true, data: { updated, skipped } });
  }
  if (url.pathname.startsWith("/tasks/") && req.method === "PATCH") {
    try {
      const id = decodeURIComponent(url.pathname.slice("/tasks/".length));
      const data = await body(req);
      const existing = await env.DB.prepare("SELECT * FROM tasks_current WHERE task_id = ?").bind(id).first();
      if (!existing) return json({ success: false, error: "Task not found" }, { status: 404 });
      // Optimistic concurrency: a caller that read the task first (e.g. the WhatsApp
      // command handlers) can pass the status it saw, so a second writer that already
      // changed the row (a retried webhook delivery, or a concurrent portal edit) is
      // rejected instead of silently double-applying (double score increments, duplicate messages).
      if (data.expectedStatus !== void 0 && String(existing.status) !== String(data.expectedStatus)) {
        return json({ success: false, error: "Task status changed since it was read", currentStatus: existing.status }, { status: 409 });
      }
      const recurring = ["daily", "weekly", "monthly"].includes(String(existing?.category || "").toLowerCase());
      const closing = ["completed", "verified"].includes(String(data.status || "").toLowerCase());
      if (recurring && closing) {
        delete data.status;
        delete data.completedAt;
        delete data.verifiedAt;
      }
      const updates = ["updated_at = ?"];
      const binds = [nowIso()];
      for (const [field, column] of [
        ["status", "status"],
        ["priority", "priority"],
        ["startDate", "start_date"],
        ["endDate", "end_date"],
        ["delayedDate", "delayed_date"],
        ["delayReason", "delay_reason"],
        ["revisionStatus", "revision_status"],
        ["notes", "notes"],
        ["acceptedAt", "accepted_at"],
        ["completedAt", "completed_at"],
        ["verifiedAt", "verified_at"],
        ["handoffUid", "handoff_uid"],
        ["handoffName", "handoff_name"],
        ["category", "category"],
        ["handoffWa", "handoff_wa"],
        ["dayKey", "day_key"],
        ["monthKey", "month_key"],
        ["weekKey", "week_key"],
        ["newTaskId", "task_id"]
      ]) {
        if (data[field] === null) {
          updates.push(`${column} = NULL`);
        } else if (data[field] !== void 0) {
          updates.push(`${column} = ?`);
          binds.push(data[field]);
        }
      }
      if (data.endDate !== void 0 && data.dayKey === void 0) {
        if (data.endDate) {
          const dStr = String(data.endDate).slice(0, 10);
          if (/^\d{4}-\d{2}-\d{2}$/.test(dStr)) {
            updates.push("day_key = ?", "month_key = ?");
            binds.push(dStr, dStr.slice(0, 7));
          }
        } else {
          updates.push("day_key = NULL", "month_key = NULL");
        }
      }
      binds.push(id);
      await env.DB.prepare(`UPDATE tasks_current SET ${updates.join(", ")} WHERE task_id = ?`).bind(...binds).run();
      const updatedRow = await env.DB.prepare("SELECT * FROM tasks_current WHERE task_id = ?").bind(id).first();
      await adjustTaskCount(env, existing, updatedRow);
      if (data.scoreIncrement?.uid && data.scoreIncrement?.field) {
        const col = data.scoreIncrement.field === "tasksCompleted" ? "tasks_completed" : data.scoreIncrement.field === "onTimeCount" ? "on_time_count" : data.scoreIncrement.field === "lateCount" ? "late_count" : "tasks_assigned";
        await env.DB.prepare(`UPDATE scores SET ${col} = ${col} + 1, last_updated = ? WHERE uid = ?`).bind(nowIso(), data.scoreIncrement.uid).run();
      }
      if (!recurring && (existing?.assigned_to || updatedRow?.assigned_to)) {
        await refreshDelegationForTaskChange(env, existing, updatedRow);
      }
      return json({ success: true, data: taskFromRow(updatedRow) });
    } catch (err) {
      return json({ success: false, error: err.stack || err.message || String(err) }, { status: 500 });
    }
  }
  if (url.pathname.startsWith("/tasks/") && req.method === "DELETE") {
    return json({ success: false, error: 'Use reversible task deletion' }, { status: 409 });
  }
  return null;
}
__name(routeTasks, "routeTasks");
async function routeScores(req, env, url) {
  if (url.pathname === "/scores" && req.method === "GET") {
    const uid = url.searchParams.get("uid");
    const monthKey = url.searchParams.get("month") || new Date().toISOString().slice(0, 7);
    await evaluateHrSlaPenalties(env).catch(() => {});
    const penaltyMap = await getHrPenaltySummaryMap(env, monthKey).catch(() => new Map());
    // late_count only increments when a task is completed past its due date. A task
    // that's still open and already past its due date (delayed_date, else end_date)
    // is just as late — this adds it to the displayed count without persisting it,
    // since it must drop back out the moment the task is completed or re-dated.
    const stillOverdueMap = await env.DB.prepare(
      `SELECT assigned_to AS uid, COUNT(*) AS n FROM tasks_current
       WHERE status IN ('Pending Accept','In Progress','Delay Requested','Overdue')
         AND LOWER(COALESCE(category,'')) NOT IN ('daily','weekly','monthly')
         AND COALESCE(NULLIF(delayed_date,''), NULLIF(end_date,'')) IS NOT NULL
         AND date(COALESCE(NULLIF(delayed_date,''), NULLIF(end_date,'')),'+5 hours','+30 minutes') < date('now','+5 hours','+30 minutes')
       GROUP BY assigned_to`
    ).all()
      .then((res) => new Map((res.results || []).map((r) => [r.uid, Number(r.n) || 0])))
      .catch(() => new Map());
    const enrichScore = (row) => {
      const base = scoreFromRow(row);
      const pen = penaltyMap.get(base.uid);
      const overdueCount = pen ? pen.overdueCount : 0;
      const penaltyPoints = pen ? pen.penaltyPoints : 0;
      return {
        ...base,
        lateCount: base.lateCount + (stillOverdueMap.get(base.uid) || 0),
        helpDeskOverdueCount: overdueCount,
        helpDeskPenaltyPoints: penaltyPoints,
        adjustedScore: Math.max(0, (base.monthlyScore || 0) - penaltyPoints),
        penaltyMonthKey: monthKey,
        helpDeskPenalties: pen ? pen.penalties : [],
      };
    };
    if (uid) {
      const row = await env.DB.prepare("SELECT * FROM scores WHERE uid = ?").bind(uid).first();
      return json({ success: true, data: row ? enrichScore(row) : null });
    }
    const rows = await env.DB.prepare("SELECT * FROM scores ORDER BY monthly_score DESC").all();
    return json({ success: true, data: rows.results.map(enrichScore) });
  }
  if (url.pathname === "/logs" && req.method === "POST") {
    const data = await body(req);
    await log(env, data.type || "WEBHOOK_RAW", data.message || "", data);
    return json({ success: true });
  }
  if (url.pathname === "/scores/increment" && req.method === "POST") {
    const data = await body(req);
    const fields = [...data.fields ?? [], ...data.field ? [data.field] : []];
    if (!data.uid || fields.length === 0) return json({ success: false, error: "uid and field(s) are required" }, { status: 400 });
    const counts = {
      tasksAssigned: fields.filter((field) => field === "tasksAssigned").length,
      tasksCompleted: fields.filter((field) => field === "tasksCompleted").length,
      onTimeCount: fields.filter((field) => field === "onTimeCount").length,
      lateCount: fields.filter((field) => field === "lateCount").length
    };
    const now = nowIso();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO scores (uid, name, department, wa_number, tasks_assigned, tasks_completed, on_time_count, late_count, monthly_score, last_updated)
       SELECT uid, name, department, wa_number, 0, 0, 0, 0, 0, ? FROM users WHERE uid = ?`
    ).bind(now, data.uid).run();
    await env.DB.prepare(
      `UPDATE scores
       SET tasks_assigned = tasks_assigned + ?,
           tasks_completed = tasks_completed + ?,
           on_time_count = on_time_count + ?,
           late_count = late_count + ?,
           monthly_score = CASE
             WHEN tasks_assigned + ? > 0 THEN MIN(100,MAX(0,ROUND(((on_time_count + ? + 0.5 * (late_count + ?)) * 100.0) / (tasks_assigned + ?))))
             ELSE 0
           END,
           last_updated = ?
       WHERE uid = ?`
    ).bind(
      counts.tasksAssigned,
      counts.tasksCompleted,
      counts.onTimeCount,
      counts.lateCount,
      counts.tasksAssigned,
      counts.onTimeCount,
      counts.lateCount,
      counts.tasksAssigned,
      now,
      data.uid
    ).run();
    return json({ success: true });
  }
  return null;
}
__name(routeScores, "routeScores");
async function routeRevisions(req, env, url) {
  if (url.pathname === "/revisions" && req.method === "GET") {
    const status = url.searchParams.get("status");
    const taskId = url.searchParams.get("taskId");
    const requestedBy = url.searchParams.get("requestedBy");
    const handoffUid = url.searchParams.get("handoffUid");
    const visibleForUid = url.searchParams.get("visibleForUid");
    const search = (url.searchParams.get("search") || "").trim();
    const isPaginated = url.searchParams.get("paginate") === "true";
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit === "all" ? 5000 : Math.max(Number(rawLimit || 50), 1);
    const page = Math.max(Number(url.searchParams.get("page") || 1), 1);
    const offset = Number(url.searchParams.get("offset") ?? ((page - 1) * limit));

    let orderClause = "ORDER BY created_at DESC";
    if (status === "resolved" || status === "approved" || status === "rejected") {
      orderClause = "ORDER BY COALESCE(decided_at, created_at) DESC";
    } else if (!status || status === "all") {
      orderClause = "ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, CASE WHEN status = 'pending' THEN created_at ELSE COALESCE(decided_at, created_at) END DESC";
    }

    if (handoffUid) {
      const clauses2 = ["t.handoff_uid = ?"];
      const binds2 = [handoffUid];
      if (status === "pending") {
        clauses2.push("r.status = 'pending'");
      } else if (status === "resolved") {
        clauses2.push("r.status IN ('approved', 'rejected')");
      } else if (status && status !== "all") {
        clauses2.push("r.status = ?");
        binds2.push(status);
      }
      if (search) {
        clauses2.push("(r.task_id LIKE ? OR r.requested_by_name LIKE ? OR r.reason LIKE ?)");
        binds2.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      const countRow = await env.DB.prepare(
        `SELECT COUNT(*) as total FROM revisions r
         JOIN tasks_current t ON t.task_id = r.task_id
         WHERE ${clauses2.join(" AND ")}`
      ).bind(...binds2).first();
      const total = Number(countRow?.total || 0);

      const rows2 = await env.DB.prepare(
        `SELECT r.* FROM revisions r
         JOIN tasks_current t ON t.task_id = r.task_id
         WHERE ${clauses2.join(" AND ")}
         ${orderClause.replace(/(\bcreated_at\b|\bdecided_at\b|\bstatus\b)/g, 'r.$1')}
         LIMIT ? OFFSET ?`
      ).bind(...binds2, limit, offset).all();

      const items = rows2.results.map(revisionFromRow);
      if (isPaginated) {
        return json({
          success: true,
          data: {
            items,
            pagination: { page, limit, offset, total, totalPages: Math.max(1, Math.ceil(total / limit)), hasMore: offset + items.length < total }
          }
        });
      }
      return json({ success: true, data: items });
    }
    if (visibleForUid) {
      const clauses2 = ["(r.requested_by = ? OR t.handoff_uid = ?)"];
      const binds2 = [visibleForUid, visibleForUid];
      if (status === "pending") {
        clauses2.push("r.status = 'pending'");
      } else if (status === "resolved") {
        clauses2.push("r.status IN ('approved', 'rejected')");
      } else if (status && status !== "all") {
        clauses2.push("r.status = ?");
        binds2.push(status);
      }
      if (search) {
        clauses2.push("(r.task_id LIKE ? OR r.requested_by_name LIKE ? OR r.reason LIKE ?)");
        binds2.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      const countRow = await env.DB.prepare(
        `SELECT COUNT(*) as total FROM revisions r
         LEFT JOIN tasks_current t ON t.task_id = r.task_id
         WHERE ${clauses2.join(" AND ")}`
      ).bind(...binds2).first();
      const total = Number(countRow?.total || 0);

      const rows2 = await env.DB.prepare(
        `SELECT r.* FROM revisions r
         LEFT JOIN tasks_current t ON t.task_id = r.task_id
         WHERE ${clauses2.join(" AND ")}
         ${orderClause.replace(/(\bcreated_at\b|\bdecided_at\b|\bstatus\b)/g, 'r.$1')}
         LIMIT ? OFFSET ?`
      ).bind(...binds2, limit, offset).all();

      const items = rows2.results.map(revisionFromRow);
      if (isPaginated) {
        return json({
          success: true,
          data: {
            items,
            pagination: { page, limit, offset, total, totalPages: Math.max(1, Math.ceil(total / limit)), hasMore: offset + items.length < total }
          }
        });
      }
      return json({ success: true, data: items });
    }
    const clauses = [];
    const binds = [];
    if (status === "pending") {
      clauses.push("status = 'pending'");
    } else if (status === "resolved") {
      clauses.push("status IN ('approved', 'rejected')");
    } else if (status && status !== "all") {
      clauses.push("status = ?");
      binds.push(status);
    }
    if (taskId) {
      clauses.push("task_id = ?");
      binds.push(taskId);
    }
    if (requestedBy) {
      clauses.push("requested_by = ?");
      binds.push(requestedBy);
    }
    const department=url.searchParams.get('department');
    if(department){clauses.push('task_id IN (SELECT task_id FROM tasks_current WHERE department=?)');binds.push(department);}
    if (search) {
      clauses.push("(task_id LIKE ? OR requested_by_name LIKE ? OR reason LIKE ?)");
      binds.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";

    const countRow = await env.DB.prepare(`SELECT COUNT(*) as total FROM revisions ${where}`).bind(...binds).first();
    const total = Number(countRow?.total || 0);

    const rows = await env.DB.prepare(`SELECT * FROM revisions ${where} ${orderClause} LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all();
    const items = rows.results.map(revisionFromRow);

    if (isPaginated) {
      return json({
        success: true,
        data: {
          items,
          pagination: { page, limit, offset, total, totalPages: Math.max(1, Math.ceil(total / limit)), hasMore: offset + items.length < total }
        }
      });
    }
    return json({ success: true, data: items });
  }
  if (url.pathname === "/revisions" && req.method === "POST") {
    const data = await body(req);
    const id = randomId("rev_");
    const now = nowIso();
    const taskId = data.taskId || "";
    const type = data.type || "delay";
    await env.DB.prepare(
      "INSERT INTO revisions (id, task_id, requested_by, requested_by_name, requested_date, reason, status, decided_by, decided_by_name, decided_at, created_at, type) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)"
    ).bind(id, taskId, data.requestedBy || "", data.requestedByName || "", data.requestedDate || now, data.reason || "", "pending", now, type).run();
    if (taskId) {
      if (type === "dead") {
        await env.DB.prepare(
          "UPDATE tasks_current SET revision_status = 'requested', delay_reason = ?, status = 'Dead Requested', updated_at = ? WHERE task_id = ?"
        ).bind(data.reason || null, now, taskId).run();
      } else if (type === "due_date") {
        const requestedDateStr = (data.requestedDate || '').slice(0, 10);
        const startDateStr = (data.startDate || '').slice(0, 10);
        await env.DB.prepare(
          "UPDATE tasks_current SET revision_status = 'requested', start_date = COALESCE(NULLIF(?, ''), start_date), delayed_date = ?, delay_reason = ?, accepted_at = COALESCE(accepted_at, ?), status = CASE WHEN status IN ('Pending Accept', 'In Progress') THEN 'In Progress' ELSE status END, updated_at = ? WHERE task_id = ?"
        ).bind(startDateStr, requestedDateStr || null, data.reason || null, now, now, taskId).run();
      } else {
        const requestedDateStr = (data.requestedDate || '').slice(0, 10);
        await env.DB.prepare(
          "UPDATE tasks_current SET revision_status = 'requested', delayed_date = ?, delay_reason = ?, status = CASE WHEN status = 'In Progress' THEN 'Delay Requested' ELSE status END, updated_at = ? WHERE task_id = ?"
        ).bind(requestedDateStr || null, data.reason || null, now, taskId).run();
      }
    }
    return json({ success: true, data: revisionFromRow(await env.DB.prepare("SELECT * FROM revisions WHERE id = ?").bind(id).first()) }, { status: 201 });
  }
  if (url.pathname === "/revisions" && req.method === "PATCH") {
    const data = await body(req);
    if (!data.revisionId) return json({ success: false, error: "revisionId is required" }, { status: 400 });
    const decision = data.decision || "approved";
    if (!['approved', 'rejected'].includes(decision)) return json({ success: false, error: "Invalid revision decision" }, { status: 400 });
    const now = nowIso();
    const revRow = await env.DB.prepare("SELECT * FROM revisions WHERE id = ?").bind(data.revisionId).first();
    if (!revRow) return json({ success: false, error: "Revision not found" }, { status: 404 });
    if (data.taskId && String(data.taskId) !== String(revRow.task_id)) return json({ success: false, error: "Revision does not belong to this task" }, { status: 400 });
    if (revRow.status !== 'pending') return json({ success: false, error: "Revision has already been decided" }, { status: 409 });

    const task = revRow.task_id
      ? await env.DB.prepare("SELECT handoff_uid FROM tasks_current WHERE task_id=?").bind(revRow.task_id).first()
      : null;
    if (!task) return json({ success: false, error: "Revision task not found" }, { status: 404 });

    const isDead = revRow.type === "dead";
    const isDueDate = revRow.type === "due_date";
    if ((isDead || isDueDate) && data.actorRole !== "admin") {
      return json({ success: false, error: isDead ? "Only admin can approve or reject dead task requests" : "Only admin can approve or reject due date requests" }, { status: 403 });
    }
    if (!isDead && !isDueDate && data.actorRole !== "admin" && String(task.handoff_uid || '') !== String(data.decidedBy || '')) {
      return json({ success: false, error: "Only the task checker or an admin can decide this revision" }, { status: 403 });
    }

    const decisionResult = await env.DB.prepare("UPDATE revisions SET status = ?, decided_by = ?, decided_by_name = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
      .bind(decision, data.decidedBy || null, data.decidedByName || null, now, data.revisionId).run();
    if (Number(decisionResult.meta?.changes || 0) === 0) return json({ success: false, error: "Revision has already been decided" }, { status: 409 });

    if (revRow.task_id) {
      if (isDead) {
        if (decision === "approved") {
          await env.DB.prepare(
            "UPDATE tasks_current SET status = 'Dead', revision_status = 'accepted', delay_reason = NULL, updated_at = ? WHERE task_id = ?"
          ).bind(now, revRow.task_id).run();
        } else {
          await env.DB.prepare(
            "UPDATE tasks_current SET status = 'In Progress', revision_status = 'rejected', delay_reason = NULL, updated_at = ? WHERE task_id = ?"
          ).bind(now, revRow.task_id).run();
        }
      } else {
        if (decision === "approved" && revRow.requested_date) {
          const newEndDate = revRow.requested_date.slice(0, 10);
          const dayKey = newEndDate;
          const monthKey = newEndDate.slice(0, 7);
          await env.DB.prepare(
            "UPDATE tasks_current SET end_date = ?, day_key = ?, month_key = ?, revision_status = 'accepted', delayed_date = NULL, delay_reason = NULL, status = CASE WHEN status = 'Delay Requested' THEN 'In Progress' ELSE status END, updated_at = ? WHERE task_id = ?"
          ).bind(newEndDate, dayKey, monthKey, now, revRow.task_id).run();
        } else {
          await env.DB.prepare(
            "UPDATE tasks_current SET revision_status = 'rejected', delayed_date = NULL, delay_reason = NULL, status = CASE WHEN status = 'Delay Requested' THEN 'In Progress' ELSE status END, updated_at = ?"
          ).bind(now, revRow.task_id).run();
        }
      }
    }
    const updated = await env.DB.prepare("SELECT * FROM revisions WHERE id = ?").bind(data.revisionId).first();
    return json({ success: true, data: revisionFromRow(updated) });
  }
  return null;
}
__name(routeRevisions, "routeRevisions");
async function routeCrm(req, env, url) {
  if (url.pathname === "/crm" && req.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM crm_leads ORDER BY updated_at DESC").all();
    return json({ success: true, data: rows.results.map(crmLeadFromRow) });
  }
  if (url.pathname === "/crm" && req.method === "POST") {
    const data = await body(req);
    const id = randomId("crm_");
    const now = nowIso();
    await env.DB.prepare(
      "INSERT INTO crm_leads (id, name, company_name, contact_name, phone, email, source, status, stage, notes, owner_uid, owner_name, next_follow_up, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, data.companyName || data.contactName || "", data.companyName || "", data.contactName || "", normalizeWa(data.phone), data.email || null, data.source || "Manual", data.stage || "New", data.stage || "New", data.notes || null, data.ownerUid || "", data.ownerName || "", data.nextFollowUp || null, now, now).run();
    return json({ success: true, data: crmLeadFromRow(await env.DB.prepare("SELECT * FROM crm_leads WHERE id = ?").bind(id).first()) }, { status: 201 });
  }
  return null;
}
__name(routeCrm, "routeCrm");
async function routeAutomations(req, env, url) {
  if (url.pathname === "/automations" && req.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM automations ORDER BY created_at DESC").all();
    return json({ success: true, data: rows.results.map(automationFromRow) });
  }
  if (url.pathname === "/automations" && req.method === "POST") {
    const data = await body(req);
    const id = randomId("auto_");
    const now = nowIso();
    const config = {
      trigger: data.trigger || "Task Overdue",
      action: data.action || "Notify Admin",
      target: data.target || "",
      messageTemplate: data.messageTemplate || "",
      createdBy: data.createdBy || "",
      createdByName: data.createdByName || ""
    };
    await env.DB.prepare("INSERT INTO automations (id, name, type, is_active, config_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, data.name || "", data.trigger || "Task Overdue", data.isActive === false ? 0 : 1, JSON.stringify(config), now, now).run();
    return json({ success: true, data: automationFromRow(await env.DB.prepare("SELECT * FROM automations WHERE id = ?").bind(id).first()) }, { status: 201 });
  }
  if (url.pathname === "/automations" && req.method === "PATCH") {
    const data = await body(req);
    if (!data.id) return json({ success: false, error: "id is required" }, { status: 400 });
    await env.DB.prepare("UPDATE automations SET is_active = ?, updated_at = ? WHERE id = ?").bind(data.isActive === false ? 0 : 1, nowIso(), data.id).run();
    return json({ success: true });
  }
  return null;
}
__name(routeAutomations, "routeAutomations");
function parseBucketJson(raw) {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    return {
      planned: Number(value?.planned ?? 0),
      done: Number(value?.done ?? 0),
      onTime: Number(value?.onTime ?? 0)
    };
  } catch {
    return { planned: 0, done: 0, onTime: 0 };
  }
}
__name(parseBucketJson, "parseBucketJson");
function misWeeklyFromRow(row) {
  if (!row) return null;
  let parameters = [];
  let correctedAt = '';
  try { const stored = JSON.parse(row.checklist_json || '{}'); if (Array.isArray(stored.parameters)) parameters = stored.parameters; correctedAt = String(stored.correctedAt || ''); } catch {}
  return {
    id: row.id,
    uid: row.uid || null,
    name: row.name,
    department: row.department || "",
    waNumber: row.wa_number || "",
    checklist: parseBucketJson(row.checklist_json),
    parameters,
    correctedAt,
    delegation: parseBucketJson(row.delegation_json),
    fms: parseBucketJson(row.fms_json),
    planned: Number(row.planned ?? 0),
    done: Number(row.done ?? 0),
    onTime: Number(row.on_time ?? 0),
    gapPercent: row.gap_percent == null ? null : Number(row.gap_percent),
    gapDecimal: row.gap_decimal == null ? null : Number(row.gap_decimal),
    onTimeGapPercent: row.on_time_gap_percent == null ? null : Number(row.on_time_gap_percent),
    weekKey: row.week_key,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    weekNumber: Number(row.week_number ?? 0),
    monthName: row.month_name,
    year: Number(row.year ?? 0),
    combinedWeek: row.combined_week || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
__name(misWeeklyFromRow, "misWeeklyFromRow");
let _misMonthlyTableReady = false;
async function ensureMisMonthlyTable(env) {
  if (_misMonthlyTableReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mis_monthly (
      id TEXT PRIMARY KEY,
      uid TEXT,
      name TEXT NOT NULL,
      department TEXT,
      wa_number TEXT,
      checklist_json TEXT,
      delegation_json TEXT,
      fms_json TEXT,
      planned INTEGER DEFAULT 0,
      done INTEGER DEFAULT 0,
      on_time INTEGER DEFAULT 0,
      gap_percent REAL,
      gap_decimal REAL,
      on_time_gap_percent REAL,
      month_key TEXT NOT NULL,
      month_start TEXT NOT NULL,
      month_end TEXT NOT NULL,
      month_name TEXT NOT NULL,
      year INTEGER NOT NULL,
      created_at TEXT,
      updated_at TEXT
    )`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_mis_monthly_month ON mis_monthly(year, month_key)`),
  ]);
  _misMonthlyTableReady = true;
}
function misMonthlyFromRow(row) {
  if (!row) return null;
  let parameters = [];
  try {
    const stored = JSON.parse(row.checklist_json || '{}');
    if (Array.isArray(stored.parameters)) parameters = stored.parameters;
  } catch {}
  return {
    id: row.id,
    uid: row.uid || null,
    name: row.name,
    department: row.department || "",
    waNumber: row.wa_number || "",
    checklist: parseBucketJson(row.checklist_json),
    parameters,
    delegation: parseBucketJson(row.delegation_json),
    fms: parseBucketJson(row.fms_json),
    planned: Number(row.planned ?? 0),
    done: Number(row.done ?? 0),
    onTime: Number(row.on_time ?? 0),
    gapPercent: row.gap_percent == null ? null : Number(row.gap_percent),
    gapDecimal: row.gap_decimal == null ? null : Number(row.gap_decimal),
    onTimeGapPercent: row.on_time_gap_percent == null ? null : Number(row.on_time_gap_percent),
    monthKey: row.month_key,
    monthStart: row.month_start,
    monthEnd: row.month_end,
    monthName: row.month_name,
    year: Number(row.year ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
function misArchiveFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    timestamp: row.timestamp,
    name: row.name,
    uid: row.uid || null,
    h4: row.h4 == null ? null : Number(row.h4),
    h5: row.h5 == null ? null : Number(row.h5),
    weekKey: row.week_key,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    createdAt: row.created_at
  };
}
__name(misArchiveFromRow, "misArchiveFromRow");
async function mergeReconciledWeekly(env, rows, url) {
  const conditions=['verified=1'],binds=[];
  const weekKey=url.searchParams.get('weekKey');
  if(weekKey){
    const match=weekKey.match(/^(\d{4})-W(\d{2})$/);
    if(!match)return rows;
    const year=Number(match[1]),weekNumber=Number(match[2]);
    const jan1=`${year}-01-01`;
    const jan1Dow=new Date(`${jan1}T12:00:00Z`).getUTCDay();
    const firstWeek=addDaysKeyUtc(jan1,-((jan1Dow-3+7)%7));
    conditions.push('week_start=?');binds.push(addDaysKeyUtc(firstWeek,(weekNumber-1)*7));
  }else if(url.searchParams.get('year')){
    const year=url.searchParams.get('year');
    conditions.push('week_end>=? AND week_end<?');binds.push(`${year}-01-01`,`${Number(year)+1}-01-01`);
  }
  const name=url.searchParams.get('name');
  if(name){conditions.push('name_key=?');binds.push(normalizePersonName(name));}
  const records=await env.DB.prepare(`SELECT score_json,updated_at FROM mis_reconciled_people WHERE ${conditions.join(' AND ')}`).bind(...binds).all();
  const merged=new Map(rows.map(row=>[row.weekKey+':'+normalizePersonName(row.name),row]));
  const selected=(records.results||[]).filter(record=>{const row=JSON.parse(record.score_json);return ['weekKey','name','year','monthName'].every(field=>{const value=url.searchParams.get(field);if(!value)return true;if(field==='name')return normalizePersonName(row.name)===normalizePersonName(value);if(field==='year')return row.weekEnd.slice(0,4)===value;if(field==='monthName')return new Intl.DateTimeFormat('en-US',{month:'long',timeZone:'Asia/Kolkata'}).format(new Date(row.weekEnd+'T12:00:00Z'))===value;return String(row[field])===value;});});
  for(const record of selected) {
    const row=JSON.parse(record.score_json);
    const saved=merged.get(row.weekKey+':'+normalizePersonName(row.name));
    if(saved?.correctedAt && saved.correctedAt > String(record.updated_at || '')) continue;
    merged.set(row.weekKey+':'+normalizePersonName(row.name),{...row,id:row.weekKey+'_'+normalizePersonName(row.name).replace(/\s+/g,'-'),weekNumber:Number(row.weekKey.split('W')[1]),monthName:new Intl.DateTimeFormat('en-US',{month:'long',timeZone:'Asia/Kolkata'}).format(new Date(row.weekEnd+'T12:00:00Z')),year:Number(row.weekEnd.slice(0,4)),combinedWeek:row.weekStart+' - '+row.weekEnd,createdAt:'',updatedAt:''});
  }
  let result=Array.from(merged.values());
  if(url.pathname.endsWith('/latest')) {
    const latest=new Map();for(const row of result){const key=normalizePersonName(row.name);if(!latest.has(key)||row.weekStart>latest.get(key).weekStart)latest.set(key,row);}result=Array.from(latest.values());
  }
  for(const field of ['weekKey','year','monthName','name']) {const value=url.searchParams.get(field);if(value)result=result.filter(row=>field==='name'?normalizePersonName(row.name)===normalizePersonName(value):String(row[field])===value);}
  return result.sort((a,b)=>a.weekStart.localeCompare(b.weekStart)||a.name.localeCompare(b.name));
}
async function routeMis(req, env, url) {
  if (url.pathname === '/mis/reconciled' && req.method === 'GET') {
    const weekStart=url.searchParams.get('weekStart'),weekEnd=url.searchParams.get('weekEnd');
    if(!weekStart || !weekEnd) return json({success:false,error:'weekStart and weekEnd required'},{status:400});
    const result=await env.DB.prepare(`SELECT r.score_json FROM mis_reconciled_people r
      WHERE r.week_start=? AND r.week_end=? AND r.verified=1
        AND NOT EXISTS (SELECT 1 FROM mis_weekly w
          WHERE w.id=json_extract(r.score_json,'$.weekKey') || '_' || REPLACE(r.name_key,' ','-')
            AND json_extract(w.checklist_json,'$.correctedAt')>COALESCE(r.updated_at,''))`).bind(weekStart,weekEnd).all();
    return json({success:true,data:(result.results||[]).map(record=>JSON.parse(record.score_json))});
  }

  if (url.pathname === "/mis/weekly" && req.method === "GET") {
    const weekKey = url.searchParams.get("weekKey");
    const year = url.searchParams.get("year");
    const monthName = url.searchParams.get("monthName");
    const name = url.searchParams.get("name");
    const clauses = [];
    const binds = [];
    if (weekKey) {
      clauses.push("week_key = ?");
      binds.push(weekKey);
    }
    if (year) {
      clauses.push("year = ?");
      binds.push(Number(year));
    }
    if (monthName) {
      clauses.push("month_name = ?");
      binds.push(monthName);
    }
    if (name) {
      clauses.push("LOWER(name) = ?");
      binds.push(String(name).trim().toLowerCase());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = await env.DB.prepare(
      `SELECT * FROM mis_weekly ${where} ORDER BY week_start ASC, name ASC`
    ).bind(...binds).all();
    return json({ success: true, data: await mergeReconciledWeekly(env, rows.results.map(misWeeklyFromRow), url) });
  }
  if (url.pathname === "/mis/weekly/latest" && req.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM mis_weekly ORDER BY week_start DESC, name ASC").all();
    const latest = /* @__PURE__ */ new Map();
    for (const row of rows.results) {
      const mapped = misWeeklyFromRow(row);
      if (!mapped) continue;
      const key = String(mapped.name || "").trim().toLowerCase();
      const existing = latest.get(key);
      if (!existing || mapped.weekStart > existing.weekStart) latest.set(key, mapped);
    }
    return json({ success: true, data: await mergeReconciledWeekly(env, Array.from(latest.values()), url) });
  }
  if (url.pathname === "/mis/weekly/batch" && req.method === "POST") {
    const data = await body(req);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (rows.length === 0) return json({ success: true, data: { written: 0 } });
    const now = nowIso();
    const statements = [];
    for (const row of rows) {
      const id = String(row.id || "");
      if (!id || !row.name || !row.weekKey) continue;
      statements.push(
        env.DB.prepare(
          `INSERT INTO mis_weekly (
            id, uid, name, department, wa_number,
            checklist_json, delegation_json, fms_json,
            planned, done, on_time, gap_percent, gap_decimal, on_time_gap_percent,
            week_key, week_start, week_end, week_number, month_name, year, combined_week,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uid = excluded.uid,
            name = excluded.name,
            department = excluded.department,
            wa_number = excluded.wa_number,
            checklist_json = CASE WHEN json_extract(mis_weekly.checklist_json,'$.correctedAt') IS NOT NULL
              THEN json_set(excluded.checklist_json,'$.correctedAt',json_extract(mis_weekly.checklist_json,'$.correctedAt'))
              ELSE excluded.checklist_json END,
            delegation_json = excluded.delegation_json,
            fms_json = excluded.fms_json,
            planned = excluded.planned,
            done = excluded.done,
            on_time = excluded.on_time,
            gap_percent = excluded.gap_percent,
            gap_decimal = excluded.gap_decimal,
            on_time_gap_percent = excluded.on_time_gap_percent,
            week_key = excluded.week_key,
            week_start = excluded.week_start,
            week_end = excluded.week_end,
            week_number = excluded.week_number,
            month_name = excluded.month_name,
            year = excluded.year,
            combined_week = excluded.combined_week,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          row.uid || null,
          row.name,
          row.department || "",
          row.waNumber || "",
          JSON.stringify({ ...(row.checklist || { planned: 0, done: 0, onTime: 0 }), parameters: Array.isArray(row.parameters) ? row.parameters : [] }),
          JSON.stringify(row.delegation || { planned: 0, done: 0, onTime: 0 }),
          JSON.stringify(row.fms || { planned: 0, done: 0, onTime: 0 }),
          Number(row.planned ?? 0),
          Number(row.done ?? 0),
          Number(row.onTime ?? 0),
          row.gapPercent == null ? null : Number(row.gapPercent),
          row.gapDecimal == null ? null : Number(row.gapDecimal),
          row.onTimeGapPercent == null ? null : Number(row.onTimeGapPercent),
          row.weekKey,
          row.weekStart,
          row.weekEnd,
          Number(row.weekNumber ?? 0),
          row.monthName || "",
          Number(row.year ?? 0),
          row.combinedWeek || "",
          row.createdAt || now,
          row.updatedAt || now
        )
      );
    }
    for (let i = 0; i < statements.length; i += 50) {
      await env.DB.batch(statements.slice(i, i + 50));
    }
    return json({ success: true, data: { written: statements.length } });
  }
  if (url.pathname === "/mis/monthly" && req.method === "GET") {
    await ensureMisMonthlyTable(env);
    const monthKey = url.searchParams.get("monthKey");
    const year = url.searchParams.get("year");
    const monthName = url.searchParams.get("monthName");
    const name = url.searchParams.get("name");
    const clauses = [];
    const binds = [];
    if (monthKey) {
      clauses.push("month_key = ?");
      binds.push(monthKey);
    }
    if (year) {
      clauses.push("year = ?");
      binds.push(Number(year));
    }
    if (monthName) {
      clauses.push("month_name = ?");
      binds.push(monthName);
    }
    if (name) {
      clauses.push("LOWER(name) = ?");
      binds.push(String(name).trim().toLowerCase());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = await env.DB.prepare(
      `SELECT * FROM mis_monthly ${where} ORDER BY month_key ASC, name ASC`
    ).bind(...binds).all();
    return json({ success: true, data: rows.results.map(misMonthlyFromRow) });
  }
  if (url.pathname === "/mis/monthly/batch" && req.method === "POST") {
    await ensureMisMonthlyTable(env);
    const data = await body(req);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (rows.length === 0) return json({ success: true, data: { written: 0 } });
    const now = nowIso();
    const statements = [];
    for (const row of rows) {
      const id = String(row.id || "");
      if (!id || !row.name || !row.monthKey) continue;
      statements.push(
        env.DB.prepare(
          `INSERT INTO mis_monthly (
            id, uid, name, department, wa_number,
            checklist_json, delegation_json, fms_json,
            planned, done, on_time, gap_percent, gap_decimal, on_time_gap_percent,
            month_key, month_start, month_end, month_name, year,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uid = excluded.uid,
            name = excluded.name,
            department = excluded.department,
            wa_number = excluded.wa_number,
            checklist_json = excluded.checklist_json,
            delegation_json = excluded.delegation_json,
            fms_json = excluded.fms_json,
            planned = excluded.planned,
            done = excluded.done,
            on_time = excluded.on_time,
            gap_percent = excluded.gap_percent,
            gap_decimal = excluded.gap_decimal,
            on_time_gap_percent = excluded.on_time_gap_percent,
            month_key = excluded.month_key,
            month_start = excluded.month_start,
            month_end = excluded.month_end,
            month_name = excluded.month_name,
            year = excluded.year,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          row.uid || null,
          row.name,
          row.department || "",
          row.waNumber || "",
          JSON.stringify({ ...(row.checklist || { planned: 0, done: 0, onTime: 0 }), parameters: Array.isArray(row.parameters) ? row.parameters : [] }),
          JSON.stringify(row.delegation || { planned: 0, done: 0, onTime: 0 }),
          JSON.stringify(row.fms || { planned: 0, done: 0, onTime: 0 }),
          Number(row.planned ?? 0),
          Number(row.done ?? 0),
          Number(row.onTime ?? 0),
          row.gapPercent == null ? null : Number(row.gapPercent),
          row.gapDecimal == null ? null : Number(row.gapDecimal),
          row.onTimeGapPercent == null ? null : Number(row.onTimeGapPercent),
          row.monthKey,
          row.monthStart || "",
          row.monthEnd || "",
          row.monthName || "",
          Number(row.year ?? 0),
          row.createdAt || now,
          row.updatedAt || now
        )
      );
    }
    for (let i = 0; i < statements.length; i += 50) {
      await env.DB.batch(statements.slice(i, i + 50));
    }
    return json({ success: true, data: { written: statements.length } });
  }
  if (url.pathname === "/mis/archive" && req.method === "GET") {
    const weekKey = url.searchParams.get("weekKey");
    const clauses = [];
    const binds = [];
    if (weekKey) {
      clauses.push("week_key = ?");
      binds.push(weekKey);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = await env.DB.prepare(
      `SELECT * FROM mis_archive ${where} ORDER BY timestamp DESC LIMIT 2000`
    ).bind(...binds).all();
    return json({ success: true, data: rows.results.map(misArchiveFromRow) });
  }
  if (url.pathname === "/mis/archive/batch" && req.method === "POST") {
    const data = await body(req);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (rows.length === 0) return json({ success: true, data: { written: 0 } });
    const now = nowIso();
    const statements = [];
    for (const row of rows) {
      const id = String(row.id || randomId("misarch_"));
      if (!row.name || !row.weekKey) continue;
      statements.push(
        env.DB.prepare(
          `INSERT INTO mis_archive (
            id, timestamp, name, uid, h4, h5, week_key, week_start, week_end, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          row.timestamp || now,
          row.name,
          row.uid || null,
          row.h4 == null ? null : Number(row.h4),
          row.h5 == null ? null : Number(row.h5),
          row.weekKey,
          row.weekStart || "",
          row.weekEnd || "",
          row.createdAt || now
        )
      );
    }
    for (let i = 0; i < statements.length; i += 50) {
      await env.DB.batch(statements.slice(i, i + 50));
    }
    return json({ success: true, data: { written: statements.length } });
  }
  // One-off maintenance: re-runs the now-fixed delegation formula (due date only,
  // never start_date) over every stored weekly snapshot. refreshDelegationMisSnapshot
  // already no-ops when a recomputed bucket matches what's stored, so this is safe to
  // call repeatedly and only ever rewrites rows the old start_date fallback got wrong.
  if (url.pathname === "/mis/delegation/recompute-all" && req.method === "POST") {
    const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 150), 1), 300);
    const totalRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM mis_weekly WHERE uid IS NOT NULL AND uid != ''").first();
    const total = Number(totalRow?.n || 0);
    const rows = await env.DB.prepare(
      "SELECT id, uid, name, week_key, week_start, week_end, week_number, month_name, year, delegation_json FROM mis_weekly WHERE uid IS NOT NULL AND uid != '' ORDER BY id LIMIT ? OFFSET ?"
    ).bind(limit, offset).all();
    const before = new Map((rows.results || []).map((r) => [r.id, r.delegation_json]));
    const current = currentMisWeekPeriod();
    for (const r of rows.results || []) {
      const targetWeek = {
        weekKey: r.week_key, weekStart: r.week_start, weekEnd: r.week_end,
        weekNumber: r.week_number, monthName: r.month_name, year: r.year,
        isCurrent: r.week_start === current.weekStart,
      };
      await refreshDelegationMisSnapshot(env, r.uid, targetWeek);
    }
    const ids = (rows.results || []).map((r) => r.id);
    const after = ids.length
      ? await env.DB.prepare(
          "SELECT id, uid, name, week_key, delegation_json FROM mis_weekly WHERE id IN (" + ids.map(() => "?").join(",") + ")"
        ).bind(...ids).all().catch(() => ({ results: [] }))
      : { results: [] };
    const changed = (after.results || [])
      .filter((r) => r.delegation_json !== before.get(r.id))
      .map((r) => ({ id: r.id, uid: r.uid, name: r.name, weekKey: r.week_key, before: before.get(r.id), after: r.delegation_json }));
    const nextOffset = offset + (rows.results || []).length;
    return json({ success: true, data: { total, checked: (rows.results || []).length, offset, nextOffset, done: nextOffset >= total, changed: changed.length, rows: changed } });
  }
  return null;
}
__name(routeMis, "routeMis");
async function routeChecklist(req, env, url) {
  if (url.pathname === "/checklist/completions" && req.method === "GET") {
    const uid = url.searchParams.get("uid");
    if (!uid) return json({ success: false, error: "uid is required" }, { status: 400 });
    const taskId = url.searchParams.get("taskId");
    const periodKey = url.searchParams.get("periodKey");
    const periodKeys = url.searchParams.getAll("periodKey");
    const clauses = ["uid = ?"];
    const binds = [uid];
    if (taskId) {
      clauses.push("task_id = ?");
      binds.push(taskId);
    }
    if (periodKeys.length > 1) {
      clauses.push(`period_key IN (${periodKeys.map(() => "?").join(",")})`);
      binds.push(...periodKeys);
    } else if (periodKey) {
      clauses.push("period_key = ?");
      binds.push(periodKey);
    }
    const rows = await env.DB.prepare(`SELECT * FROM checklist_completions WHERE ${clauses.join(" AND ")}`).bind(...binds).all();
    return json({
      success: true,
      data: rows.results.map((row) => ({
        id: row.id,
        taskId: row.task_id,
        uid: row.uid,
        category: row.category,
        periodKey: row.period_key,
        completedAt: row.completed_at
      }))
    });
  }
  if (url.pathname === "/checklist/completions" && req.method === "POST") {
    const data = await body(req);
    const now = nowIso();
    const id = data.id || randomId("chk_");
    await env.DB.prepare("INSERT INTO checklist_completions (id, task_id, uid, category, period_key, completed_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, data.taskId || "", data.uid || "", data.category || "", data.periodKey || "", now).run();
    return json({ success: true, data: { ...data, id, completedAt: now } }, { status: 201 });
  }
  return null;
}
__name(routeChecklist, "routeChecklist");
function recurringTemplateFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    description: row.description || "",
    assignedTo: row.assigned_to || "",
    assignedToName: row.assigned_to_name || "",
    department: row.department || "",
    frequency: row.frequency || row.category,
    dayOfWeek: row.day_of_week != null ? Number(row.day_of_week) : null,
    dayOfMonth: row.day_of_month != null ? Number(row.day_of_month) : null,
    timeOfDay: row.time_of_day || "10:00",
    isActive: row.is_active !== 0,
    metadata: JSON.parse(row.metadata_json || "{}"),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
__name(recurringTemplateFromRow, "recurringTemplateFromRow");
var periodRowsTableReady = false;
async function ensurePeriodRowsTable(env) {
  if (periodRowsTableReady) return;
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS recurring_period_rows (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL,
      period_key TEXT NOT NULL,
      month_key TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT,
      description TEXT,
      assigned_to TEXT,
      assigned_to_name TEXT,
      department TEXT,
      due_date TEXT,
      period_start TEXT,
      period_end TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      completed_at TEXT,
      is_on_time INTEGER DEFAULT 1,
      remark TEXT,
      remark_by TEXT,
      remark_at TEXT,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT,
      updated_at TEXT,
      UNIQUE(template_id, period_key)
    )
  `).run();
  await env.DB.prepare("ALTER TABLE recurring_period_rows ADD COLUMN remark_at TEXT").run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_month ON recurring_period_rows(month_key, category, is_deleted)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_template ON recurring_period_rows(template_id, is_deleted)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_user_date ON recurring_period_rows(assigned_to, category, due_date, is_deleted, status)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_due ON recurring_period_rows(due_date, category, is_deleted, status)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_due_filter ON recurring_period_rows(due_date, is_deleted, status)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_month_filter ON recurring_period_rows(month_key, is_deleted, status)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_period_rows_name_due ON recurring_period_rows(assigned_to_name, due_date, is_deleted, status)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status ON tasks_current(assigned_to, status)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks_current(status, created_at)"
  ).run().catch(() => null);
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_tasks_handoff_status ON tasks_current(handoff_uid, status)"
  ).run().catch(() => null);
  periodRowsTableReady = true;
}
__name(ensurePeriodRowsTable, "ensurePeriodRowsTable");
function periodRowFromDb(row) {
  if (!row) return null;
  const deleted = Number(row.is_deleted) === 1 || String(row.status || "") === "Deleted";
  const status = deleted ? "Deleted" : String(row.status || "Pending");
  const completed = status === "Completed" || status === "Verified";
  return {
    id: row.id,
    templateId: row.template_id,
    taskId: row.template_id,
    periodKey: row.period_key,
    monthKey: row.month_key,
    category: row.category,
    title: row.title || "",
    description: row.description || row.title || "",
    userId: row.assigned_to || "",
    userName: row.assigned_to_name || "Unassigned",
    department: row.department || "",
    dueDate: row.due_date || row.period_key,
    periodStart: row.period_start || row.period_key,
    periodEnd: row.period_end || row.period_key,
    status,
    completed,
    completedAt: row.completed_at || null,
    isOnTime: row.is_on_time !== 0 && row.is_on_time !== false,
    dead: deleted || status === "Dead",
    deadAt: row.deleted_at || null,
    remark: row.remark || "",
    remarkBy: row.remark_by || "",
    remarkAt: row.remark_at || null,
    isDeleted: deleted,
    label: `${row.category || "Recurring"} Task`
  };
}
__name(periodRowFromDb, "periodRowFromDb");
// Precomputes the two lookups materializeMonthForTemplate otherwise repeats once per
// template: build it once per bulk backfill (across potentially 1,000+ templates) instead
// of issuing ~2 extra point reads per template per month.
async function buildMaterializeContext(env) {
  const [usersRes, locksRes] = await Promise.all([
    env.DB.prepare("SELECT uid, name, is_active FROM users").all(),
    env.DB.prepare("SELECT name_key, week_start, week_end FROM mis_reconciled_people WHERE verified = 1").all(),
  ]);
  const usersByUid = /* @__PURE__ */ new Map();
  const usersByName = /* @__PURE__ */ new Map();
  for (const row of usersRes.results || []) {
    if (row.uid) usersByUid.set(String(row.uid), row);
    const nameKey = normalizePersonName(row.name);
    if (nameKey) {
      const matches = usersByName.get(nameKey) || [];
      matches.push(row);
      usersByName.set(nameKey, matches);
    }
  }
  const locksByName = /* @__PURE__ */ new Map();
  for (const row of locksRes.results || []) {
    const key = String(row.name_key || "");
    if (!key) continue;
    if (!locksByName.has(key)) locksByName.set(key, []);
    locksByName.get(key).push({ week_start: row.week_start, week_end: row.week_end });
  }
  return { usersByUid, usersByName, locksByName };
}
__name(buildMaterializeContext, "buildMaterializeContext");
async function materializeMonthForTemplate(env, template, monthKey, ctx) {
  await ensurePeriodRowsTable(env);
  if (template.isActive === false || template.is_active === 0 || template.metadata?.deleted || template.is_deleted === 1) {
    return { inserted: 0, monthKey, count: 0, skippedInactive: true };
  }
  const assigneeUid = template.assignedTo || template.userId || "";
  const assigneeName = template.assignedToName || template.userName || "";
  let userRow = null;
  if (ctx && ctx.usersByUid && ctx.usersByName) {
    userRow = assigneeUid
      ? ctx.usersByUid.get(assigneeUid) || null
      : (ctx.usersByName.get(normalizePersonName(assigneeName)) || []).length === 1
        ? ctx.usersByName.get(normalizePersonName(assigneeName))[0]
        : null;
  } else if (assigneeUid) {
    userRow = await env.DB.prepare("SELECT uid, is_active FROM users WHERE uid = ? LIMIT 1").bind(assigneeUid).first();
  } else if (assigneeName) {
    const matches = await env.DB.prepare(
      "SELECT uid, is_active FROM users WHERE name != '' AND LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 2"
    ).bind(assigneeName).all();
    if ((matches.results || []).length === 1) userRow = matches.results[0];
  }
  if (!userRow || Number(userRow.is_active) !== 1) {
    return { inserted: 0, monthKey, count: 0, skippedInactiveUser: true };
  }
  const nameKey = normalizePersonName(template.assignedToName);
  let lockRows;
  if (ctx && ctx.locksByName) {
    lockRows = ctx.locksByName.get(nameKey) || [];
  } else {
    const locks = await env.DB.prepare('SELECT week_start, week_end FROM mis_reconciled_people WHERE name_key = ? AND verified = 1').bind(nameKey).all();
    lockRows = locks.results || [];
  }
  const specs = buildMonthPeriodRows(template, monthKey).filter(spec => !lockRows.some(lock => spec.dueDate >= lock.week_start && spec.dueDate <= lock.week_end));
  if (specs.length === 0) return { inserted: 0, monthKey };
  const now = nowIso();
  const stmts = specs.map(spec => env.DB.prepare(
    `INSERT OR IGNORE INTO recurring_period_rows (
      id, template_id, period_key, month_key, category, title, description,
      assigned_to, assigned_to_name, department, due_date, period_start, period_end,
      status, is_deleted, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 0, ?, ?)`
  ).bind(
    periodRowId(spec.templateId, spec.periodKey),
    spec.templateId,
    spec.periodKey,
    spec.monthKey,
    spec.category,
    spec.title,
    spec.description,
    spec.assignedTo,
    spec.assignedToName,
    spec.department,
    spec.dueDate,
    spec.periodStart,
    spec.periodEnd,
    now,
    now
  ));
  let inserted = 0;
  try {
    // One batched round trip instead of one request per period row.
    await env.DB.batch(stmts);
    inserted = stmts.length;
  } catch {
    // Preserve the original best-effort behaviour if the batch itself fails for any reason.
    for (const stmt of stmts) {
      try {
        await stmt.run();
        inserted += 1;
      } catch {
      }
    }
  }
  return { inserted, monthKey, count: specs.length };
}
__name(materializeMonthForTemplate, "materializeMonthForTemplate");
async function templatesWithPeriodRows(env, templateIds) {
  await ensurePeriodRowsTable(env);
  const found = /* @__PURE__ */ new Set();
  if (templateIds.length === 0) return found;
  for (let i = 0; i < templateIds.length; i += 80) {
    const chunk = templateIds.slice(i, i + 80);
    const sql = `SELECT DISTINCT template_id FROM recurring_period_rows WHERE template_id IN (${chunk.map(() => "?").join(",")})`;
    const res = await env.DB.prepare(sql).bind(...chunk).all();
    for (const row of res.results || []) found.add(String(row.template_id));
  }
  return found;
}
__name(templatesWithPeriodRows, "templatesWithPeriodRows");
async function ensureCurrentMonthRows(env, templates, monthKey) {
  for (const t of templates) {
    // Materialize if no row exists for this month (works for both new and existing templates)
    const existing = await env.DB.prepare(
      "SELECT 1 AS ok FROM recurring_period_rows WHERE template_id = ? AND month_key = ? LIMIT 1"
    ).bind(t.id, monthKey).first();
    if (existing) continue;
    await materializeMonthForTemplate(env, t, monthKey);
  }
}
__name(ensureCurrentMonthRows, "ensureCurrentMonthRows");
function getIstDateParts(date = /* @__PURE__ */ new Date()) {
  const istOffsetMs = 5.5 * 60 * 60 * 1e3;
  const istDate = new Date(date.getTime() + istOffsetMs);
  const year = istDate.getUTCFullYear();
  const monthNum = istDate.getUTCMonth() + 1;
  const month = String(monthNum).padStart(2, "0");
  const day = String(istDate.getUTCDate()).padStart(2, "0");
  const dayOfWeek = istDate.getUTCDay();
  const dayOfWeekIso = dayOfWeek === 0 ? 7 : dayOfWeek;
  const dateStr = `${year}-${month}-${day}`;
  const monthStr = `${year}-${month}`;
  return { year, monthNum, month, day, dayOfWeek, dayOfWeekIso, dateStr, monthStr };
}
__name(getIstDateParts, "getIstDateParts");
function getIstPartsForDateStr(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return getIstDateParts();
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 6, 0, 0));
  const dayOfWeek = dt.getUTCDay();
  const dayOfWeekIso = dayOfWeek === 0 ? 7 : dayOfWeek;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const endOfMonthStr = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return {
    year: y,
    monthNum: m,
    month: String(m).padStart(2, "0"),
    day: String(d).padStart(2, "0"),
    dayOfWeek,
    dayOfWeekIso,
    dateStr,
    monthStr: `${y}-${String(m).padStart(2, "0")}`,
    endOfMonthStr
  };
}
__name(getIstPartsForDateStr, "getIstPartsForDateStr");
function addDaysDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}
__name(addDaysDateStr, "addDaysDateStr");
var OPEN_RECURRING_STATUSES = ["in progress", "pending", "pending accept", "delay requested", "overdue"];
function dateKeyOf(value) {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}
__name(dateKeyOf, "dateKeyOf");
async function resolveRecurringDefinition(env, id) {
  const tmpl = recurringTemplateFromRow(
    await env.DB.prepare("SELECT * FROM recurring_templates WHERE id = ?").bind(id).first()
  );
  if (tmpl) return tmpl;
  const task = await env.DB.prepare("SELECT * FROM tasks_current WHERE task_id = ?").bind(id).first();
  if (!task) return null;
  return taskAsRecurringTemplate(task);
}
__name(resolveRecurringDefinition, "resolveRecurringDefinition");
// Every page of a bulk backfill (default 40-80 ids) re-reads the full active-templates
// set below; it's cheap per row but was being read from scratch on every single page
// request. A short in-isolate cache collapses repeated pages of the same backfill run
// into one read, without risking staleness beyond a few seconds.
let activeTemplateIdsCache = null;
async function loadActiveTemplateIds(env) {
  if (activeTemplateIdsCache && activeTemplateIdsCache.until > Date.now()) {
    return activeTemplateIdsCache.ids;
  }
  const templatesRes = await env.DB.prepare(
    `SELECT t.id FROM recurring_templates t
     JOIN users u ON u.uid = t.assigned_to
     WHERE t.is_active = 1
       AND u.is_active = 1
     ORDER BY t.id ASC`
  ).all();
  const ids = new Set((templatesRes.results || []).map((r) => String(r.id || "")).filter(Boolean));
  activeTemplateIdsCache = { ids, until: Date.now() + 15000 };
  return ids;
}
__name(loadActiveTemplateIds, "loadActiveTemplateIds");
async function listRecurringDefinitionIds(env, offset, limit) {
  const openStatuses = ["Pending Accept", "In Progress", "Delay Requested", "Overdue"];
  const statusPlaceholders = openStatuses.map(() => "?").join(",");
  // Active recurring_templates no longer have a hard row-count assumption baked in here —
  // there are 1,000+ today — but the set is still small enough to read in full and cache.
  const templateIds = await loadActiveTemplateIds(env);

  // Also paginate through tasks_current standing tasks. COUNT(*) OVER() rides along with
  // the same query (SQLite evaluates window functions over the full matching set before
  // LIMIT/OFFSET truncate the output) so the total no longer needs a second round trip —
  // except on an empty page, where the window function has nothing to report from.
  const standing = await env.DB.prepare(
    `SELECT t.task_id AS id, COUNT(*) OVER() AS total_n FROM tasks_current t
     JOIN users u ON u.uid = t.assigned_to
     WHERE LOWER(t.category) IN ('daily', 'weekly', 'monthly')
       AND t.status IN (${statusPlaceholders})
       AND u.is_active = 1
       AND NOT EXISTS (
         SELECT 1 FROM recurring_templates rt
         WHERE (rt.id = t.task_id OR (
           LOWER(TRIM(rt.assigned_to_name)) = LOWER(TRIM(t.assigned_to_name))
           AND LOWER(rt.category) = LOWER(t.category)
           AND LOWER(TRIM(rt.title)) = LOWER(TRIM(t.description))
         ))
         AND (rt.is_active = 0 OR json_extract(rt.metadata_json, '$.deleted') = 1)
       )
     ORDER BY t.task_id ASC
     LIMIT ? OFFSET ?`
  ).bind(...openStatuses, limit, offset).all();
  const standingRows = standing.results || [];
  const standingIds = standingRows.map((r) => String(r.id)).filter(Boolean);

  // Merge: standing page + all template IDs not already in standing page
  const ids = [...standingIds];
  for (const id of templateIds) {
    if (!ids.includes(id)) ids.push(id);
  }

  let standingTotal = standingRows.length > 0 ? Number(standingRows[0].total_n || 0) : 0;
  if (standingRows.length === 0 && offset === 0) {
    // Genuinely zero matches vs. an offset past the end look the same from the window
    // function alone; only the very first page needs the explicit count to tell them apart.
    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM tasks_current t
       JOIN users u ON u.uid = t.assigned_to
       WHERE LOWER(t.category) IN ('daily', 'weekly', 'monthly')
         AND t.status IN (${statusPlaceholders})
         AND u.is_active = 1
         AND NOT EXISTS (
           SELECT 1 FROM recurring_templates rt
           WHERE (rt.id = t.task_id OR (
             LOWER(TRIM(rt.assigned_to_name)) = LOWER(TRIM(t.assigned_to_name))
             AND LOWER(rt.category) = LOWER(t.category)
             AND LOWER(TRIM(rt.title)) = LOWER(TRIM(t.description))
           ))
           AND (rt.is_active = 0 OR json_extract(rt.metadata_json, '$.deleted') = 1)
         )`
    ).bind(...openStatuses).first();
    standingTotal = Number(countRow?.n || 0);
  }
  // Total is the union of standing tasks + unique template IDs
  // But since we always return all template IDs on every page, mark done when standing is exhausted
  const standingPageLen = standingIds.length;
  const done = offset + standingPageLen >= standingTotal;
  return { ids, total: standingTotal + templateIds.size, nextOffset: offset + standingPageLen, done };
}
__name(listRecurringDefinitionIds, "listRecurringDefinitionIds");
function taskAsRecurringTemplate(row) {
  const anchor = dateKeyOf(row.end_date) || dateKeyOf(row.start_date);
  let dayOfWeek = null;
  let dayOfMonth = null;
  if (anchor) {
    const [y, m, d] = anchor.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 6, 0, 0));
    const dow = dt.getUTCDay();
    dayOfWeek = dow === 0 ? 7 : dow;
    dayOfMonth = d;
  }
  const category = String(row.category || "Daily");
  const description = String(row.description || "");
  const [firstLine, ...rest] = description.split("\n");
  return {
    id: String(row.task_id || ""),
    category,
    title: firstLine.slice(0, 180) || "Recurring Task",
    description,
    assignedTo: row.assigned_to || "",
    assignedToName: row.assigned_to_name || "",
    department: row.department || "",
    frequency: category,
    dayOfWeek,
    dayOfMonth,
    timeOfDay: "10:00",
    isActive: true,
    metadata: {},
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || ""
  };
}
__name(taskAsRecurringTemplate, "taskAsRecurringTemplate");
async function deleteRecurringDefinition(env, templateId, startDate, actor) {
  const today = getIstDateParts().dateStr;
  const actorName = (typeof actor === 'object' ? actor?.name : typeof actor === 'string' ? actor : '') || 'Admin';
  const [templateRow, sourceTask, periodRow] = await Promise.all([
    env.DB.prepare("SELECT * FROM recurring_templates WHERE id=?").bind(templateId).first(),
    env.DB.prepare("SELECT * FROM tasks_current WHERE task_id=? AND LOWER(category) IN ('daily','weekly','monthly')").bind(templateId).first(),
    env.DB.prepare("SELECT * FROM recurring_period_rows WHERE template_id=? LIMIT 1").bind(templateId).first()
  ]);
  if (!templateRow && !sourceTask && !periodRow) return null;
  if (templateRow && JSON.parse(templateRow.metadata_json || '{}').deleted) return { deletedId: templateId, deletedPeriods: 0, permanent: false, alreadyDeleted: true };

  const definition = templateRow ? recurringTemplateFromRow(templateRow) : sourceTask
    ? taskAsRecurringTemplate(sourceTask) : taskAsRecurringTemplate({
      task_id: templateId, category: periodRow.category, description: periodRow.description || periodRow.title,
      assigned_to: periodRow.assigned_to, assigned_to_name: periodRow.assigned_to_name,
      department: periodRow.department, end_date: periodRow.due_date,
      created_at: periodRow.created_at, updated_at: periodRow.updated_at
    });
  const now = nowIso();
  const cutoff = startDate || today;
  const metadata = { ...definition.metadata, deleted: true, deletedAt: now, deletedBy: actorName, deletedByName: actorName, deletedPreviousActive: templateRow ? templateRow.is_active !== 0 : true, deletedFrom: cutoff };
  const duplicateTemplatesRes = await env.DB.prepare(
    `SELECT id, metadata_json FROM recurring_templates
     WHERE id != ?
       AND LOWER(TRIM(assigned_to_name)) = LOWER(TRIM(?))
       AND LOWER(category) = LOWER(?)
       AND LOWER(TRIM(title)) = LOWER(TRIM(?))
       AND (is_active = 1 OR json_extract(metadata_json, '$.deleted') IS NULL OR json_extract(metadata_json, '$.deleted') != 1)`
  ).bind(templateId, definition.assignedToName || '', definition.category || '', definition.title || definition.description || '').all();
  const duplicateIds = (duplicateTemplatesRes.results || []).map(r => String(r.id || '')).filter(Boolean);
  const allTargetIds = [templateId, ...duplicateIds];
  const idPlaceholders = allTargetIds.map(() => '?').join(',');
  // Date-filter deletion preserves all completed history and unfinished dates before the selected start.
  const deletePeriods = startDate
    ? `template_id IN (${idPlaceholders}) AND is_deleted=0 AND due_date>=? AND status NOT IN ('Completed','Verified')`
    : `template_id IN (${idPlaceholders}) AND is_deleted=0 AND (COALESCE(NULLIF(period_end,''),NULLIF(due_date,''),substr(period_key,1,10))>=? OR status NOT IN ('Completed','Verified'))`;
  const changedHistory = await env.DB.prepare(`SELECT assigned_to,assigned_to_name,due_date,period_key FROM recurring_period_rows WHERE ${deletePeriods} AND due_date<?`)
    .bind(...allTargetIds, cutoff, currentMisWeekPeriod().weekStart).all();
  if (sourceTask && sourceTask.status !== 'Deleted') await ensureDeletionsTable(env);
  const statements = [
    env.DB.prepare(`INSERT INTO recurring_templates
      (id,category,title,description,assigned_to,assigned_to_name,department,frequency,day_of_week,day_of_month,time_of_day,is_active,metadata_json,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)
      ON CONFLICT(id) DO UPDATE SET is_active=0,metadata_json=excluded.metadata_json,updated_at=excluded.updated_at`)
      .bind(templateId, definition.category, definition.title, definition.description,
        definition.assignedTo, definition.assignedToName, definition.department, definition.frequency,
        definition.dayOfWeek, definition.dayOfMonth, definition.timeOfDay,
        JSON.stringify(metadata), definition.createdAt || now, now),
    ...((duplicateTemplatesRes.results || []).map(dup => {
      let dupMeta = {};
      try { dupMeta = JSON.parse(dup.metadata_json || '{}'); } catch {}
      const nextDupMeta = { ...dupMeta, deleted: true, deletedAt: now, deletedBy: actorName, deletedByName: actorName, deletedFrom: cutoff };
      return env.DB.prepare("UPDATE recurring_templates SET is_active=0,metadata_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(nextDupMeta), now, dup.id);
    })),
    env.DB.prepare(`UPDATE recurring_period_rows SET is_deleted=1,status='Deleted',deleted_at=?,updated_at=? WHERE ${deletePeriods}`).bind(now, now, ...allTargetIds, cutoff),
    env.DB.prepare("UPDATE tasks_current SET status='Deleted',updated_at=? WHERE (task_id=? OR (LOWER(TRIM(assigned_to_name))=LOWER(TRIM(?)) AND LOWER(category)=LOWER(?) AND LOWER(TRIM(description))=LOWER(TRIM(?)))) AND LOWER(category) IN ('daily','weekly','monthly') AND status!='Deleted'").bind(now, templateId, definition.assignedToName || '', definition.category || '', definition.description || definition.title || '')
  ];
  if (sourceTask && sourceTask.status !== 'Deleted') {
    statements.push(env.DB.prepare('INSERT INTO task_deletions(task_id,previous_status,deleted_at) VALUES (?,?,?) ON CONFLICT(task_id) DO UPDATE SET previous_status=excluded.previous_status,deleted_at=excluded.deleted_at').bind(templateId, sourceTask.status, now));
  }
  const periodStmtIdx = 1 + (duplicateTemplatesRes.results || []).length;
  const results = await env.DB.batch(statements);
  if (sourceTask && sourceTask.status !== 'Deleted') {
    await adjustTaskCount(env, sourceTask, null);
  }
  const affectedWeeks = new Map();
  for (const row of changedHistory.results || []) {
    const week = misWeekForDate(row.due_date || row.period_key);
    if (week) affectedWeeks.set(`${row.assigned_to || row.assigned_to_name}:${week.weekStart}`, row);
  }
  for (const row of affectedWeeks.values()) await refreshChecklistMisSnapshot(env, row);
  activeTemplateIdsCache = null;
  return { deletedId: templateId, deletedPeriods: Number(results[periodStmtIdx]?.meta?.changes || 0), permanent: false, keptPastCompletions: true };
}
__name(deleteRecurringDefinition, "deleteRecurringDefinition");
function recurringTitleKey(row) {
  const title = String(row.description || "").split("\n")[0].toLowerCase().replace(/\s+/g, " ").trim();
  const name = String(row.assigned_to_name || "").trim().toLowerCase();
  const category = String(row.category || "").toLowerCase();
  return `${name}|${category}|${title}`;
}
__name(recurringTitleKey, "recurringTitleKey");
async function loadOpenRecurringTasks(env, category, userName) {
  let query = `SELECT t.* FROM tasks_current t
    JOIN users u ON u.uid = t.assigned_to
    WHERE LOWER(t.category) IN ('daily', 'weekly', 'monthly')
    AND LOWER(t.status) IN ('in progress','pending','pending accept','delay requested','overdue')
    AND u.is_active = 1
    AND NOT EXISTS (
      SELECT 1 FROM recurring_templates rt
      WHERE (rt.id = t.task_id OR (
        LOWER(TRIM(rt.assigned_to_name)) = LOWER(TRIM(t.assigned_to_name))
        AND LOWER(rt.category) = LOWER(t.category)
        AND LOWER(TRIM(rt.title)) = LOWER(TRIM(t.description))
      ))
      AND (rt.is_active = 0 OR json_extract(rt.metadata_json, '$.deleted') = 1)
    )`;
  const binds = [];
  if (category && category.toLowerCase() !== "all") {
    query += " AND LOWER(t.category) = LOWER(?)";
    binds.push(category);
  }
  if (userName) {
    query += " AND LOWER(t.assigned_to_name) = LOWER(?)";
    binds.push(userName);
  }
  const res = await env.DB.prepare(query).bind(...binds).all();
  const groups = /* @__PURE__ */ new Map();
  for (const row of res.results) {
    const key = recurringTitleKey(row);
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  const definitions = [];
  for (const list of groups.values()) {
    const open = list.filter((row) => OPEN_RECURRING_STATUSES.includes(String(row.status || "").toLowerCase()));
    const latestClosed = list.slice().sort((a, b) => {
      const aDate = dateKeyOf(a.end_date) || dateKeyOf(a.start_date) || "";
      const bDate = dateKeyOf(b.end_date) || dateKeyOf(b.start_date) || "";
      return bDate.localeCompare(aDate);
    })[0];
    const primaries = open.length > 0 ? open : [latestClosed];
    const closedIds = list.filter((row) => !open.includes(row)).map((row) => String(row.task_id || "")).filter(Boolean);
    const createdDates = list.map((row) => dateKeyOf(row.created_at) || dateKeyOf(row.start_date)).filter(Boolean).sort();
    primaries.forEach((row, index) => {
      const template = taskAsRecurringTemplate(row);
      if (!template.id) return;
      template.createdAt = createdDates[0] || template.createdAt;
      template.standingStatus = String(row.status || "");
      template.anchorDate = dateKeyOf(row.end_date) || dateKeyOf(row.start_date) || dateKeyOf(row.day_key);
      template.aliasIds = index === 0 ? Array.from(/* @__PURE__ */ new Set([template.id, ...closedIds])) : [template.id];
      definitions.push(template);
    });
  }
  return definitions;
}
__name(loadOpenRecurringTasks, "loadOpenRecurringTasks");
function misCategoryKey(category, department, personName = "") {
  const cat = category.toLowerCase();
  if (cat === "weekly" || cat === "monthly") return "weekly";
  if (cat === "daily" && isSalonDailyDoer(personName)) return "salon";
  if (department.toLowerCase().includes("salon")) return "salon";
  return "office";
}
__name(misCategoryKey, "misCategoryKey");
async function routeRecurring(req, env, url) {
  const path = url.pathname;
  if (path === "/recurring/templates" && req.method === "GET") {
    const category = url.searchParams.get("category");
    const assignedTo = url.searchParams.get("assignedTo");
    const assignedToName = url.searchParams.get("assignedToName");
    const isActive = url.searchParams.get("isActive");
    const clauses = [];
    const binds = [];
    if (category) {
      clauses.push("LOWER(category) = LOWER(?)");
      binds.push(category);
    }
    if (assignedTo && assignedToName) {
      clauses.push("(assigned_to = ? OR LOWER(assigned_to_name) = LOWER(?))");
      binds.push(assignedTo, assignedToName);
    } else if (assignedTo) {
      clauses.push("assigned_to = ?");
      binds.push(assignedTo);
    } else if (assignedToName) {
      clauses.push("LOWER(assigned_to_name) = LOWER(?)");
      binds.push(assignedToName);
    }
    if (isActive != null && isActive !== "all") {
      clauses.push("is_active = ?");
      binds.push(isActive === "true" || isActive === "1" ? 1 : 0);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const sql = `SELECT * FROM recurring_templates ${where} ORDER BY category ASC, assigned_to_name ASC, created_at DESC`;
    const rows = await env.DB.prepare(sql).bind(...binds).all();
    return json({
      success: true,
      data: rows.results.map(recurringTemplateFromRow)
    });
  }
  if (path === "/recurring/templates" && req.method === "POST") {
    const data = await body(req);
    if (!data.title || !data.assignedToName) {
      return json({ success: false, error: "title and assignedToName are required" }, { status: 400 });
    }
    const now = nowIso();
    const id = (data.id && !String(data.id).startsWith("rec_") && !String(data.id).startsWith("rec_sheet_")) ? String(data.id) : (await nextTaskId(env));
    const category = String(data.category || data.frequency || "Daily");
    const title = String(data.title).trim();
    const description = String(data.description || "").trim();
    const assignedTo = String(data.assignedTo || "");
    const assignedToName = String(data.assignedToName).trim();
    const department = String(data.department || "").trim();
    const frequency = String(data.frequency || category);
    const dayOfWeek = data.dayOfWeek != null ? Number(data.dayOfWeek) : null;
    const dayOfMonth = data.dayOfMonth != null ? Number(data.dayOfMonth) : null;
    const timeOfDay = String(data.timeOfDay || "10:00");
    const isActive = data.isActive === false || data.isActive === 0 ? 0 : 1;
    const metadataJson = JSON.stringify(data.metadata || {});
    await env.DB.prepare(
      `INSERT INTO recurring_templates (
        id, category, title, description, assigned_to, assigned_to_name,
        department, frequency, day_of_week, day_of_month, time_of_day,
        is_active, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id,
      category,
      title,
      description,
      assignedTo,
      assignedToName,
      department,
      frequency,
      dayOfWeek,
      dayOfMonth,
      timeOfDay,
      isActive,
      metadataJson,
      now,
      now
    ).run();
    const created = await env.DB.prepare("SELECT * FROM recurring_templates WHERE id = ?").bind(id).first();
    const template = recurringTemplateFromRow(created);
    const monthKey = getIstDateParts().monthStr;
    const materialized = template ? await materializeMonthForTemplate(env, template, monthKey) : null;
    return json({
      success: true,
      data: template,
      meta: { materialized }
    }, { status: 201 });
  }
  const templateMatch = path.match(/^\/recurring\/templates\/([^/]+)$/);
  if (templateMatch && req.method === "GET") {
    const id = decodeURIComponent(templateMatch[1]);
    const row = await env.DB.prepare("SELECT * FROM recurring_templates WHERE id = ?").bind(id).first();
    if (!row) return json({ success: false, error: "Recurring template not found" }, { status: 404 });
    return json({ success: true, data: recurringTemplateFromRow(row) });
  }
  if (templateMatch && req.method === "PATCH") {
    const id = decodeURIComponent(templateMatch[1]);
    const data = await body(req);
    const now = nowIso();
    const updates = ["updated_at = ?"];
    const binds = [now];
    if (data.title !== void 0) {
      updates.push("title = ?");
      binds.push(String(data.title).trim());
    }
    if (data.description !== void 0) {
      updates.push("description = ?");
      binds.push(String(data.description || "").trim());
    }
    if (data.category !== void 0) {
      updates.push("category = ?");
      binds.push(String(data.category));
    }
    if (data.frequency !== void 0) {
      updates.push("frequency = ?");
      binds.push(String(data.frequency));
    }
    if (data.assignedTo !== void 0) {
      updates.push("assigned_to = ?");
      binds.push(String(data.assignedTo || ""));
    }
    if (data.assignedToName !== void 0) {
      updates.push("assigned_to_name = ?");
      binds.push(String(data.assignedToName).trim());
    }
    if (data.department !== void 0) {
      updates.push("department = ?");
      binds.push(String(data.department || "").trim());
    }
    if (data.dayOfWeek !== void 0) {
      updates.push("day_of_week = ?");
      binds.push(data.dayOfWeek != null ? Number(data.dayOfWeek) : null);
    }
    if (data.dayOfMonth !== void 0) {
      updates.push("day_of_month = ?");
      binds.push(data.dayOfMonth != null ? Number(data.dayOfMonth) : null);
    }
    if (data.timeOfDay !== void 0) {
      updates.push("time_of_day = ?");
      binds.push(String(data.timeOfDay || "10:00"));
    }
    if (data.isActive !== void 0) {
      updates.push("is_active = ?");
      binds.push(data.isActive ? 1 : 0);
    }
    if (data.metadata !== void 0) {
      updates.push("metadata_json = ?");
      binds.push(JSON.stringify(data.metadata));
    }
    binds.push(id);
    await env.DB.prepare(`UPDATE recurring_templates SET ${updates.join(", ")} WHERE id = ?`).bind(...binds).run();
    const updated = await env.DB.prepare("SELECT * FROM recurring_templates WHERE id = ?").bind(id).first();
    if (!updated) return json({ success: false, error: "Recurring template not found" }, { status: 404 });
    if (data.title !== void 0 || data.description !== void 0) {
      await env.DB.prepare(
        "UPDATE recurring_period_rows SET title = ?, description = ?, updated_at = ? WHERE template_id = ? AND is_deleted = 0 AND status NOT IN ('Completed', 'Verified', 'Dead', 'Deleted')"
      ).bind(updated.title || "", updated.description || updated.title || "", now, id).run();
    }
    return json({ success: true, data: recurringTemplateFromRow(updated) });
  }
  const templateShiftMatch = path.match(/^\/recurring\/templates\/([^/]+)\/shift$/);
  if (templateShiftMatch && req.method === "POST") {
    const id = templateShiftMatch[1];
    const data = await body(req);
    const targetUid = String(data.targetUid || "").trim();
    const targetName = String(data.targetName || "").trim();
    const targetDepartment = String(data.targetDepartment || "").trim();
    const fromDate = String(data.fromDate || getIstDateParts().dateStr).trim();
    if (!targetUid || !targetName) {
      return json({ success: false, error: "targetUid and targetName are required" }, { status: 400 });
    }
    await ensurePeriodRowsTable(env);
    const now = nowIso();
    await env.DB.prepare(
      "UPDATE recurring_templates SET assigned_to = ?, assigned_to_name = ?, department = ?, updated_at = ? WHERE id = ?"
    ).bind(targetUid, targetName, targetDepartment, now, id).run();

    const periodRes = await env.DB.prepare(
      `UPDATE recurring_period_rows
       SET assigned_to = ?, assigned_to_name = ?, department = ?, updated_at = ?
       WHERE template_id = ?
         AND status = 'Pending'
         AND due_date >= ?`
    ).bind(targetUid, targetName, targetDepartment, now, id, fromDate).run();

    const updated = await env.DB.prepare("SELECT * FROM recurring_templates WHERE id = ?").bind(id).first();
    return json({
      success: true,
      data: {
        template: recurringTemplateFromRow(updated),
        shiftedPeriodsCount: periodRes.meta?.changes ?? 0,
        fromDate,
      }
    });
  }
  if (templateMatch && req.method === "DELETE") {
    const id = templateMatch[1];
    const result = await deleteRecurringDefinition(env, id);
    if (!result) return json({ success: false, error: "Recurring task not found" }, { status: 404 });
    return json({
      success: true,
      data: result
    });
  }
  if (path === "/recurring/materialize-month" && req.method === "POST") {
    const data = await body(req);
    const monthKey = String(data.monthKey || getIstDateParts().monthStr);
    await ensurePeriodRowsTable(env);
    if (data.templateId) {
      const template = await resolveRecurringDefinition(env, String(data.templateId));
      if (!template) return json({ success: false, error: "Template not found" }, { status: 404 });
      const result = await materializeMonthForTemplate(env, template, monthKey);
      return json({ success: true, data: result });
    }
    const templatesRes = await env.DB.prepare(
      `SELECT t.* FROM recurring_templates t
       JOIN users u ON u.uid = t.assigned_to
       WHERE t.is_active = 1
         AND u.is_active = 1`
    ).all();
    const templates = (templatesRes.results || []).map(recurringTemplateFromRow).filter(Boolean);
    for (const taskTemplate of await loadOpenRecurringTasks(env, null, null)) {
      if (!templates.some((t) => t.id === taskTemplate.id)) {
        templates.push(taskTemplate);
      }
    }
    const onlyExisting = data.onlyExisting !== false;
    const withRows = onlyExisting ? await templatesWithPeriodRows(env, templates.map((t) => t.id)) : new Set(templates.map((t) => t.id));
    const materializeCtx = await buildMaterializeContext(env);
    let total = 0;
    for (const t of templates) {
      if (!withRows.has(t.id) && onlyExisting) continue;
      if (!onlyExisting || withRows.has(t.id)) {
        const r = await materializeMonthForTemplate(env, t, monthKey, materializeCtx);
        total += r.count || 0;
      }
    }
    return json({ success: true, data: { monthKey, templates: withRows.size, periodSlots: total } });
  }
  if (path === "/recurring/fix-rec-ids" && req.method === "POST") {
    const recTemplates = await env.DB.prepare(
      "SELECT id FROM recurring_templates WHERE id LIKE 'rec_%' ORDER BY created_at ASC"
    ).all();
    const results = [];
    for (const row of recTemplates.results || []) {
      const oldId = String(row.id);
      const newId = await nextTaskId(env);
      await env.DB.prepare("UPDATE recurring_templates SET id = ? WHERE id = ?").bind(newId, oldId).run();
      await env.DB.prepare(
        "UPDATE recurring_period_rows SET template_id = ?, id = ? || substr(id, length(?) + 1) WHERE template_id = ?"
      ).bind(newId, newId, oldId, oldId).run().catch(() => null);
      await env.DB.prepare("UPDATE recurring_completions SET template_id = ? WHERE template_id = ?").bind(newId, oldId).run().catch(() => null);
      results.push({ oldId, newId });
    }
    return json({ success: true, count: results.length, migrated: results });
  }
  if (path === "/recurring/migrate-to-period-rows" && req.method === "POST") {
    const data = await body(req);
    await ensurePeriodRowsTable(env);
    const months = Array.isArray(data.months) && data.months.length ? data.months.map((m) => String(m).slice(0, 7)) : [getIstDateParts().monthStr];
    const phase = String(data.phase || "all");
    const dryRun = Boolean(data.dryRun);
    const offset = Math.max(0, Number(data.offset || 0));
    const limit = Math.min(Math.max(Number(data.limit || 40), 1), 80);
    const now = nowIso();
    const summary = {
      phase,
      dryRun,
      months,
      offset,
      limit
    };
    if (phase === "materialize" || phase === "all") {
      const page = data.templateId ? { ids: [String(data.templateId)], total: 1, nextOffset: offset + 1, done: true } : await listRecurringDefinitionIds(env, offset, limit);
      const materializeCtx = dryRun ? null : await buildMaterializeContext(env);
      let slots = 0;
      let defs = 0;
      const errors = [];
      for (const id of page.ids) {
        const t = await resolveRecurringDefinition(env, id);
        if (!t) {
          errors.push({ id, monthKey: "", error: "definition not found" });
          defs += 1;
          continue;
        }
        for (const monthKey of months) {
          try {
            if (dryRun) {
              slots += buildMonthPeriodRows(t, monthKey).length;
            } else {
              const r = await materializeMonthForTemplate(env, t, monthKey, materializeCtx);
              slots += r.count || 0;
            }
          } catch (err) {
            errors.push({
              id: t.id,
              title: String(t.title || "").slice(0, 80),
              monthKey,
              error: String(err?.message || err)
            });
          }
        }
        defs += 1;
      }
      summary.definitionCount = page.total;
      summary.materialize = {
        definitionsProcessed: defs,
        periodSlots: slots,
        nextOffset: page.nextOffset,
        done: page.done,
        totalDefinitions: page.total,
        errors,
        skipped: errors.map((e) => e.id),
        ids: page.ids
      };
      if (phase === "materialize") {
        return json({ success: true, data: summary });
      }
    }
    const aliasToPrimary = /* @__PURE__ */ new Map();
    if (phase === "apply" || phase === "all") {
      const applyLimit = Math.min(Math.max(Number(data.applyLimit || 300), 1), 500);
      const applyOffset = Math.max(0, Number(data.applyOffset || 0));
      const comps = await env.DB.prepare(
        `SELECT * FROM recurring_completions ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?`
      ).bind(applyLimit, applyOffset).all();
      let markedDone = 0;
      let deletedDays = 0;
      let insertedMissing = 0;
      let skipped = 0;
      const deleteIds = [];
      for (const c of comps.results || []) {
        const rawId = String(c.template_id || "");
        const primaryId = aliasToPrimary.get(rawId) || rawId;
        const cat = String(c.category || "Daily");
        const catLower = cat.toLowerCase();
        let periodKey = String(c.period_key || "");
        if (!periodKey) {
          skipped += 1;
          continue;
        }
        if (catLower === "weekly" && /^\d{4}-\d{2}-\d{2}$/.test(periodKey)) {
          periodKey = weekStartMonday(periodKey);
        }
        if (catLower === "monthly" && /^\d{4}-\d{2}-\d{2}$/.test(periodKey)) {
          periodKey = periodKey.slice(0, 7);
        }
        const status = String(c.status || "Completed");
        const rowId = periodRowId(primaryId, periodKey);
        const existing = await env.DB.prepare(
          "SELECT id FROM recurring_period_rows WHERE template_id = ? AND period_key = ? LIMIT 1"
        ).bind(primaryId, periodKey).first();
        // Legacy completions are migration input only; never overwrite a period row.
        if (existing) {
          skipped += 1;
          continue;
        }
        if (status === "Dead") {
          deletedDays += 1;
          if (c.id) deleteIds.push(String(c.id));
          continue;
        }
        if (status !== "Completed" && status !== "Verified") {
          skipped += 1;
          continue;
        }
        const monthKey = periodKey.length === 7 ? periodKey : periodKey.slice(0, 7);
        if (!dryRun) {
          await env.DB.prepare(
              `INSERT OR IGNORE INTO recurring_period_rows (
                id, template_id, period_key, month_key, category, title, description,
                assigned_to, assigned_to_name, department, due_date, period_start, period_end,
                status, completed_at, is_on_time, remark, remark_by, is_deleted, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
            ).bind(
              rowId,
              primaryId,
              periodKey,
              monthKey,
              cat.charAt(0).toUpperCase() + cat.slice(1).toLowerCase(),
              String(c.title || "Recurring Task"),
              String(c.description || c.title || ""),
              String(c.uid || ""),
              String(c.user_name || "Unassigned"),
              String(c.department || ""),
              catLower === "monthly" ? `${monthKey}-01` : catLower === "weekly" ? String(c.period_key || periodKey) : periodKey,
              periodKey,
              periodKey,
              status,
              c.completed_at || now,
              c.is_on_time === 0 ? 0 : 1,
              c.remark || null,
              c.remark_by || null,
              now,
              now
          ).run().catch(() => null);
        }
        insertedMissing += 1;
        markedDone += 1;
        if (c.id) deleteIds.push(String(c.id));
      }
      if (!dryRun && deleteIds.length && (phase === "apply" || data.deleteAfterApply !== false)) {
      }
      summary.apply = {
        scanned: (comps.results || []).length,
        markedDone,
        deletedDays,
        insertedMissing,
        skipped,
        deleteCandidateCount: deleteIds.length,
        deleteIds: deleteIds.slice(0, 20),
        // sample
        nextApplyOffset: applyOffset + (comps.results || []).length,
        done: (comps.results || []).length < applyLimit,
        // stash ids for delete phase via returning them when applyDelete=true
        ...data.applyDelete ? { deletedNow: 0 } : {}
      };
      if (data.applyDelete && !dryRun && deleteIds.length) {
        let deletedNow = 0;
        for (let i = 0; i < deleteIds.length; i += 50) {
          const chunk = deleteIds.slice(i, i + 50);
          await env.DB.prepare(
            `DELETE FROM recurring_completions WHERE id IN (${chunk.map(() => "?").join(",")})`
          ).bind(...chunk).run();
          deletedNow += chunk.length;
        }
        summary.apply.deletedNow = deletedNow;
      }
      if (phase === "apply") {
        return json({ success: true, data: summary });
      }
    }
    if (phase === "delete" || phase === "all") {
      const delLimit = Math.min(Math.max(Number(data.deleteLimit || 400), 1), 500);
      const comps = await env.DB.prepare(
        `SELECT id, template_id, period_key, category, status FROM recurring_completions LIMIT ?`
      ).bind(delLimit).all();
      const toDelete = [];
      for (const c of comps.results || []) {
        const primaryId = aliasToPrimary.get(String(c.template_id || "")) || String(c.template_id || "");
        let periodKey = String(c.period_key || "");
        const catLower = String(c.category || "").toLowerCase();
        if (catLower === "weekly" && /^\d{4}-\d{2}-\d{2}$/.test(periodKey)) periodKey = weekStartMonday(periodKey);
        if (catLower === "monthly" && /^\d{4}-\d{2}-\d{2}$/.test(periodKey)) periodKey = periodKey.slice(0, 7);
        if (String(c.status) === "Dead") {
          toDelete.push(String(c.id));
          continue;
        }
        const row = await env.DB.prepare(
          `SELECT status FROM recurring_period_rows WHERE template_id = ? AND period_key = ? LIMIT 1`
        ).bind(primaryId, periodKey).first();
        if (row && (row.status === "Completed" || row.status === "Verified")) {
          toDelete.push(String(c.id));
        }
      }
      let deleted = 0;
      if (!dryRun) {
        for (let i = 0; i < toDelete.length; i += 50) {
          const chunk = toDelete.slice(i, i + 50);
          await env.DB.prepare(
            `DELETE FROM recurring_completions WHERE id IN (${chunk.map(() => "?").join(",")})`
          ).bind(...chunk).run();
          deleted += chunk.length;
        }
      }
      summary.delete = {
        scanned: (comps.results || []).length,
        deleted: dryRun ? toDelete.length : deleted,
        done: (comps.results || []).length < delLimit
      };
    }
    return json({ success: true, data: summary });
  }
  if (path === '/recurring/period' && req.method === 'GET') {
    const templateId=url.searchParams.get('templateId'),periodKey=url.searchParams.get('periodKey');
    if(!templateId||!periodKey)return json({success:false,error:'Task and period required'},{status:400});
    const row=await env.DB.prepare('SELECT * FROM recurring_period_rows WHERE template_id=? AND period_key=?').bind(templateId,periodKey).first();
    return row?json({success:true,data:periodRowFromDb(row)}):json({success:false,error:'Checklist period not found'},{status:404});
  }
  if (path === "/recurring/checklist/batch-delete" && req.method === "POST") {
    const data = await body(req);
    const mode = data.mode; // 'day' | 'whole'
    if (mode === 'day') {
      const ids = Array.isArray(data.ids) ? data.ids.filter(Boolean) : [];
      if (!ids.length) return json({ success: false, error: 'No item IDs provided' }, { status: 400 });
      let deleted = 0;
      const changedWeeks = new Map();
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const placeholders = chunk.map(() => '?').join(',');
        const affected = await env.DB.prepare(`SELECT assigned_to,assigned_to_name,due_date,period_key FROM recurring_period_rows WHERE id IN (${placeholders})`).bind(...chunk).all();
        for (const row of affected.results || []) {
          const week = misWeekForDate(row.due_date || row.period_key);
          if (week && !week.isCurrent) changedWeeks.set(`${row.assigned_to || row.assigned_to_name}:${week.weekStart}`, row);
        }
        const result = await env.DB.prepare(`UPDATE recurring_period_rows SET is_deleted=1,deleted_at=?,updated_at=? WHERE id IN (${placeholders}) AND is_deleted=0 AND status NOT IN ('Completed','Verified')`).bind(nowIso(), nowIso(), ...chunk).run();
        deleted += Number(result.meta?.changes || 0);
      }
      for (const row of changedWeeks.values()) await refreshChecklistMisSnapshot(env, row);
      return json({ success: true, data: { deleted, mode: 'day' } });
    } else if (mode === 'whole') {
      const startDate = typeof data.startDate === 'string' ? data.startDate : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || Number.isNaN(Date.parse(startDate+'T00:00:00Z')) ||
        new Date(startDate+'T00:00:00Z').toISOString().slice(0,10)!==startDate) {
        return json({ success: false, error: 'A valid filter start date is required for whole-task deletion' }, { status: 400 });
      }
      const templateIds = Array.isArray(data.templateIds) ? [...new Set(data.templateIds.filter(id => typeof id === 'string' && id.trim()))] : [];
      if (!templateIds.length) return json({ success: false, error: 'No template IDs provided' }, { status: 400 });
      if (templateIds.length > 25) return json({ success: false, error: 'Delete at most 25 recurring tasks at once' }, { status: 400 });
      let deleted = 0, deletedPeriods = 0;
      const actorName = (typeof data.actor === 'object' ? data.actor?.name : typeof data.actor === 'string' ? data.actor : '') || 'Admin';
      for (const tId of templateIds) {
        const result = await deleteRecurringDefinition(env, tId, startDate, actorName);
        if (result) { deleted++; deletedPeriods += result.deletedPeriods; }
      }
      return json({ success: true, data: { deleted, deletedPeriods, mode: 'whole', startDate } });
    }
    return json({ success: false, error: 'Invalid batch delete mode' }, { status: 400 });
  }
  if (path === "/recurring/checklist" && req.method === "GET") {
    try {
    const startDate = url.searchParams.get('startDate'), endDate = url.searchParams.get('endDate');
    const hasDateRange=Boolean(startDate&&endDate);
    const category = url.searchParams.get('category') || 'Daily';
    const date = url.searchParams.get('date') || getIstDateParts().dateStr;
    const clauses=["is_deleted=0","status!='Deleted'"],binds=[];
    const scope=[];
    const scopeUsersRaw=url.searchParams.get('scopeUsers');
    let scopeUsers=[];
    if(scopeUsersRaw){
      try{
        const parsed=JSON.parse(scopeUsersRaw);
        if(Array.isArray(parsed))scopeUsers=parsed.filter(user=>user&&typeof user.name==='string').map(user=>({uid:typeof user.uid==='string'?user.uid.trim():'',name:user.name.trim()})).filter(user=>user.uid||user.name).slice(0,500);
      }catch{}
    }
    if(scopeUsers.length){
      const serialized=JSON.stringify(scopeUsers);
      clauses.push("(assigned_to IN (SELECT json_extract(value,'$.uid') FROM json_each(?) WHERE json_extract(value,'$.uid')!='') OR LOWER(TRIM(assigned_to_name)) IN (SELECT LOWER(TRIM(json_extract(value,'$.name'))) FROM json_each(?) WHERE json_extract(value,'$.name')!=''))");
      binds.push(serialized,serialized);
    }
    const paged=url.searchParams.has('limit');
    const scopeUid=url.searchParams.get('scopeUid')||url.searchParams.get('uid');
    const scopeName=url.searchParams.get('scopeName')||url.searchParams.get('userName');
    const scopeDepartment=url.searchParams.get('scopeDepartment');
    if(scopeUid||scopeName||scopeDepartment){
      if(scopeUid){
        scope.push(['assigned_to=?',[scopeUid]]);
      }
      if(scopeName){
        const cleanName = scopeName.trim();
        const normName = normalizePersonName(cleanName);
        // scopeUid already pins the row by an indexed, exact match (the common "mine" case
        // always sends both). Only pay for the leading-wildcard LIKE — which defeats
        // idx_period_rows_name_due and forces a full table scan — when there is no uid to
        // rely on (admin/leader filtering by a typed name alone).
        if (normName && !scopeUid) {
          scope.push(['TRIM(LOWER(assigned_to_name))=LOWER(?)',[cleanName]]);
          scope.push(['LOWER(assigned_to_name) LIKE ?',[`%${normName}%`]]);
        } else {
          scope.push(['TRIM(LOWER(assigned_to_name))=LOWER(?)',[cleanName]]);
        }
      }
      if(scopeDepartment){
        const cleanDept = scopeDepartment.trim();
        scope.push(['TRIM(LOWER(department))=LOWER(?)',[cleanDept]]);
      }
    }
    if (hasDateRange) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate>endDate) return json({success:false,error:'Invalid date range'},{status:400});
      // due_date is the source of truth. A two-month month_key filter used to
      // hide the middle months of longer history ranges and added index work.
      clauses.push('due_date>=? AND due_date<=?');binds.push(startDate, endDate);
      const catParam = url.searchParams.get('category');
      if (catParam && catParam.toLowerCase() !== 'all') { clauses.push('category=?'); binds.push(catParam); }
    } else {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!['Daily','Weekly','Monthly','All','all'].includes(category))return json({success:false,error:'Invalid checklist date or category'},{status:400});
      const months=[date.slice(0,7)];
      if(category==='Weekly'){
        const from=weekStartMonday(date),end=new Date(from+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+6);
        months.splice(0,months.length,from.slice(0,7));
        const endMonth=end.toISOString().slice(0,7);if(endMonth!==months[0])months.push(endMonth);
      }
      clauses.push('month_key IN ('+months.map(()=>'?').join(',')+')');binds.push(...months);
      if(category.toLowerCase()!=='all'){clauses.push('category=?');binds.push(category);}
      const exactDate = url.searchParams.get('exactDate') === 'true';
      if(category==='Weekly'){
        const from=weekStartMonday(date),to=new Date(from+'T12:00:00Z');to.setUTCDate(to.getUTCDate()+6);
        clauses.push('due_date>=? AND due_date<=?');binds.push(from,to.toISOString().slice(0,10));
      } else if(category==='Monthly'){
        // The month is already constrained above.
      } else if(category==='Daily' || exactDate){
        clauses.push('due_date=?');binds.push(date);
      }
    }
    if(paged){
      const cursor=url.searchParams.get('cursor');
      const cursorMatch=cursor?.match(/^(\d{4}-\d{2}-\d{2})\|(.+)$/);
      const legacyCursor=Boolean(cursor&&!cursorMatch);
      // New pages seek by the indexed date/id pair; old cursors retain their original ordering.
      const legacyOrder=legacyCursor;
      const search=String(url.searchParams.get('search')||'').trim().slice(0,100).toLowerCase();
      // Snapshot the filter (category/date/scope/search) before the cursor-seek predicate is
      // added below - the cursor only marks a position, it is not part of "how many match".
      // One COUNT(*) on this same filter is far cheaper than walking every page to find the
      // total, and only runs when the client asks (once per filter change, not per page).
      if(url.searchParams.get('includeTotal')==='true'){
        const countClauses=[...clauses],countBinds=[...binds];
        if(scope.length){countClauses.push('('+scope.map(([predicate])=>predicate).join(' OR ')+')');countBinds.push(...scope.flatMap(([,values])=>values));}
        if(search.length>=2){
          const pattern='%'+search.replace(/[\\%_]/g,'\\$&')+'%';
          countClauses.push("(LOWER(template_id) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(title,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(description,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(assigned_to_name,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(department,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(period_key,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(status,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(remark,'')) LIKE ? ESCAPE '\\')");
          countBinds.push(...Array(8).fill(pattern));
        }
        var totalCount=Number((await env.DB.prepare('SELECT COUNT(*) as total FROM recurring_period_rows WHERE '+countClauses.join(' AND ')).bind(...countBinds).first())?.total||0);
      }
      if(cursorMatch){clauses.push('(due_date,id)>(?,?)');binds.push(cursorMatch[1],cursorMatch[2]);}
      else if(cursor){clauses.push('id>?');binds.push(cursorMatch?cursorMatch[2]:cursor);}
      if(search.length>=2){
        const pattern='%'+search.replace(/[\\%_]/g,'\\$&')+'%';
        clauses.push("(LOWER(template_id) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(title,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(description,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(assigned_to_name,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(department,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(period_key,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(status,'')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(remark,'')) LIKE ? ESCAPE '\\')");
        binds.push(...Array(8).fill(pattern));
      }
      const requestedLimit=Number(url.searchParams.get('limit'));
      const defaultLimit=['Weekly','Monthly'].includes(category)?300:100;
      const limit=Math.min(300,Math.max(1,requestedLimit||defaultLimit));
      let result;
      if(scope.length>1 && !legacyOrder && (binds.length+2)*scope.length+1<=100){
        // Bound each match before merging and loading full rows for the page.
        const where=clauses.join(' AND ');
        const indexes={
          'assigned_to=?':'idx_period_active_uid_category_date_id',
          'TRIM(LOWER(assigned_to_name))=LOWER(?)':'idx_period_rows_name_norm_due',
          'TRIM(LOWER(department))=LOWER(?)':'idx_period_active_department_category_date_id',
        };
        const branches=useIndexes=>scope.map(([predicate],i)=>{
          const index=useIndexes&&clauses.includes('category=?')&&indexes[predicate];
          return `b${i} AS (SELECT id,due_date FROM recurring_period_rows ${index?'INDEXED BY '+index:''} WHERE ${where} AND ${predicate} ORDER BY due_date,id LIMIT ?)`;
        });
        const union=scope.map((_,i)=>`SELECT id,due_date FROM b${i}`).join(' UNION ');
        const values=scope.flatMap(([,values])=>[...binds,...values,limit+1]);
        const query=useIndexes=>env.DB.prepare(`WITH ${branches(useIndexes).join(',')}, matches AS (${union}), page AS (SELECT id,due_date FROM matches ORDER BY due_date,id LIMIT ?) SELECT p.* FROM page m JOIN recurring_period_rows p ON p.id=m.id ORDER BY m.due_date,m.id`).bind(...values,limit+1).all();
        try { result=await query(true); }
        catch(error) {
          if(!/no such index|no query solution/i.test(String(error?.message||error)))throw error;
          result=await query(false);
        }
      }else{
        const where=[...clauses];
        if(scope.length)where.push('('+scope.map(([predicate])=>predicate).join(' OR ')+')');
        result=await env.DB.prepare('SELECT * FROM recurring_period_rows WHERE '+where.join(' AND ')+(legacyOrder?' ORDER BY id LIMIT ?':' ORDER BY due_date,id LIMIT ?')).bind(...binds,...scope.flatMap(([,values])=>values),limit+1).all();
      }
      const found=result.results||[],hasMore=found.length>limit,selected=found.slice(0,limit);
      const items=selected.map(row=>({...periodRowFromDb(row),notes:row.description||'',frequency:row.category,canComplete:!['Completed','Verified'].includes(row.status),canManage:true,source:'period_row'}));
      const last=selected[selected.length-1];
      const totalPages=typeof totalCount==='number'?Math.max(1,Math.ceil(totalCount/limit)):null;
      return json({success:true,data:{items,hasMore,nextCursor:hasMore?(legacyOrder?last.id:`${last.due_date}|${last.id}`):null,total:typeof totalCount==='number'?totalCount:null,totalPages}});
    }
    if(scope.length){clauses.push('('+scope.map(([predicate])=>predicate).join(' OR ')+')');binds.push(...scope.flatMap(([,values])=>values));}
    const allForUsers=url.searchParams.get('allForUsers')==='true'&&scopeUsers.length>1;
    const result=await env.DB.prepare('SELECT * FROM recurring_period_rows WHERE '+clauses.join(' AND ')+' ORDER BY due_date,id'+(allForUsers?'':' LIMIT 300')).bind(...binds).all();
    const data=(result.results||[]).slice(0,300).map(row=>({...periodRowFromDb(row),notes:row.description||'',frequency:row.category,canComplete:!['Completed','Verified'].includes(row.status),canManage:true,source:'period_row'}));
    return json({success:true,data,meta:{istDate:date,count:data.length,hasMore:(result.results||[]).length>=300,readOnly:true}});
    } catch (err) {
      return json({ success: false, error: String(err?.message || err), stack: String(err?.stack || '') }, { status: 500 });
    }
  }
  if (path === "/sheet-sync/period-status" && req.method === "PATCH") {
    const data = await body(req);
    const items = Array.isArray(data.items) ? data.items : [{ id: data.id, status: data.status }];
    if (!items.length || items.length > 100 || items.some(item => !item.id || !["Completed", "Verified", "Dead"].includes(item.status))) {
      return json({ success: false, error: "Invalid sheet period update" }, { status: 400 });
    }
    const now = nowIso();
    const ids = [...new Set(items.map(item => String(item.id)))];
    const affected = await env.DB.prepare(`SELECT id,assigned_to,assigned_to_name,due_date,period_key FROM recurring_period_rows WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
    const results = await env.DB.batch(items.map(item => {
      const actualDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.actualDate || '')) ? String(item.actualDate) : null;
      const completed = item.status === 'Completed' || item.status === 'Verified';
      return env.DB.prepare(
        "UPDATE recurring_period_rows SET status=?,completed_at=CASE WHEN ? THEN COALESCE(?,completed_at) ELSE NULL END,is_on_time=COALESCE(?,is_on_time),updated_at=? WHERE id=? AND status NOT IN ('Completed', 'Verified') AND is_deleted=0"
      ).bind(item.status, completed ? 1 : 0, completed && actualDate ? `${actualDate}T12:00:00+05:30` : null, completed && actualDate ? (actualDate <= String(item.dueDate || actualDate) ? 1 : 0) : null, now, String(item.id));
    }));
    const changedIds = new Set(items.filter((_, index) => Number(results[index]?.meta?.changes || 0) > 0).map(item => String(item.id)));
    const changedWeeks = new Map();
    for (const row of affected.results || []) if (changedIds.has(row.id)) {
      const week = misWeekForDate(row.due_date || row.period_key);
      if (week && !week.isCurrent) changedWeeks.set(`${row.assigned_to || row.assigned_to_name}:${week.weekStart}`, row);
    }
    for (const row of changedWeeks.values()) await refreshChecklistMisSnapshot(env, row);
    return json({ success: true, data: { updated: results.reduce((n, result) => n + Number(result.meta?.changes || 0), 0) } });
  }
  // Complete selected checklist occurrences in one authenticated, permission-checked batch.
  if (path === "/recurring/completions/batch" && req.method === "POST") {
    const data = await body(req);
    const actor = data.actor || {};
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length || items.length > 100 || !actor.uid || !actor.name || !actor.role) {
      return json({ success: false, error: "Select between 1 and 100 valid checklist periods" }, { status: 400 });
    }
    const unique = new Map();
    for (const item of items) {
      const templateId = String(item?.templateId || "").trim();
      const periodKey = String(item?.periodKey || "");
      if (!templateId || !/^\d{4}-\d{2}-\d{2}$/.test(periodKey)) {
        return json({ success: false, error: "Invalid checklist period" }, { status: 400 });
      }
      unique.set(`${templateId}:${periodKey}`, { templateId, periodKey });
    }
    const requested = [...unique.values()];
    const rows = [];
    for (let i = 0; i < requested.length; i += 50) {
      const chunk = requested.slice(i, i + 50);
      const predicates = chunk.map(() => "(template_id=? AND period_key=?)").join(" OR ");
      const binds = chunk.flatMap(item => [item.templateId, item.periodKey]);
      const result = await env.DB.prepare(`SELECT * FROM recurring_period_rows WHERE ${predicates}`).bind(...binds).all();
      rows.push(...(result.results || []));
    }
    if (rows.length !== requested.length) return json({ success: false, error: "One or more selected checklist periods no longer exist" }, { status: 404 });

    const actorName = normalizePersonName(actor.name);
    const actorDepartment = String(actor.department || "").trim().toLowerCase();
    const isAdmin = String(actor.role).toLowerCase() === "admin";
    const isLeader = String(actor.role).toLowerCase() === "leader";
    for (const row of rows) {
      const isMine = Boolean((row.assigned_to && row.assigned_to === actor.uid) ||
        (normalizePersonName(row.assigned_to_name) && normalizePersonName(row.assigned_to_name) === actorName));
      const isTeam = isLeader && actorDepartment && actorDepartment === String(row.department || "").trim().toLowerCase();
      if (!isAdmin && !isMine && !isTeam) return json({ success: false, error: "Forbidden for one or more selected checklist periods" }, { status: 403 });
      if (row.is_deleted || row.status === "Deleted") return json({ success: false, error: "Revive deleted checklist periods before completing them" }, { status: 409 });
      const due = String(row.due_date || row.period_key).slice(0, 10);
      const today = getIstDateParts().dateStr;
      if (due > today) return json({ success: false, error: "Cannot complete future checklist periods" }, { status: 409 });
    }

    const now = nowIso();
    const updates = rows.filter(row => !["Completed", "Verified"].includes(row.status));
    const completionValues = new Map();
    const statements = updates.map(row => {
      const due = String(row.due_date || row.period_key).slice(0, 10);
      const today = getIstDateParts().dateStr;
      const daysDiff = Math.round(((Date.parse(today + "T00:00:00Z") || 0) - (Date.parse(due + "T00:00:00Z") || 0)) / 86400000);
      const onTime = row.completed_at ? Number(row.is_on_time ?? 1) : (isAdmin || daysDiff <= 1 ? 1 : 0);
      completionValues.set(String(row.id), { completedAt: row.completed_at || now, isOnTime: onTime === 1 });
      return env.DB.prepare("UPDATE recurring_period_rows SET status='Completed',completed_at=COALESCE(completed_at,?),is_on_time=?,updated_at=? WHERE id=? AND status NOT IN ('Completed','Verified') AND is_deleted=0")
        .bind(now, onTime, now, row.id);
    });
    const results = statements.length ? await env.DB.batch(statements) : [];
    const changed = new Set(updates.filter((_, index) => Number(results[index]?.meta?.changes || 0) > 0).map(row => String(row.id)));
    const changedWeeks = new Map();
    for (const row of rows) if (changed.has(String(row.id))) {
      const week = misWeekForDate(row.due_date || row.period_key);
      // Include the current week too: it has no frozen weekly snapshot, but may have a saved monthly snapshot.
      if (week) changedWeeks.set(`${row.assigned_to || row.assigned_to_name}:${week.weekStart}`, row);
    }
    for (const row of changedWeeks.values()) {
      try { await refreshChecklistMisSnapshot(env, row); }
      catch (error) { console.error('Checklist MIS refresh failed after batch completion:', error); }
    }
    return json({ success: true, data: {
      completed: rows.map(row => ({ templateId: row.template_id, periodKey: row.period_key,
        completedAt: completionValues.get(String(row.id))?.completedAt || row.completed_at || now,
        isOnTime: completionValues.get(String(row.id))?.isOnTime ?? (Number(row.is_on_time ?? 1) === 1) })),
      skipped: rows.length - changed.size
    } });
  }
  if (path === "/recurring/completions" && req.method === "POST") {
    const data=await body(req),templateId=String(data.templateId||''),periodKey=String(data.periodKey||''),action=String(data.action||'complete');
    if(!templateId||!periodKey||!['complete','verify','uncomplete','skip_day','dead','remark','revive'].includes(action))return json({success:false,error:'Invalid checklist action'},{status:400});
    const row=await env.DB.prepare('SELECT * FROM recurring_period_rows WHERE template_id=? AND period_key=?').bind(templateId,periodKey).first();
    if(!row)return json({success:false,error:'Checklist period not found'},{status:404});
    if((row.is_deleted||row.status==='Deleted')&&!['revive','remark'].includes(action))return json({success:false,error:'Revive this period before changing it'},{status:409});
    if (action === 'skip_day') {
      if (row.is_deleted) return json({ success: false, error: 'Checklist day is already deleted' }, { status: 409 });
      const now = nowIso();
      await env.DB.prepare('UPDATE recurring_period_rows SET is_deleted=1,deleted_at=?,updated_at=? WHERE template_id=? AND period_key=? AND is_deleted=0').bind(now, now, templateId, periodKey).run();
      await refreshChecklistMisSnapshot(env, row);
      return json({ success: true, data: { templateId, periodKey, deleted: true, permanent: false, deletedScope: 'day' } });
    }
    const now=nowIso(),dead=action==='dead';
    const status=dead?'Dead':action==='uncomplete'||action==='revive'?'Pending':action==='remark'?row.status:'Completed';
    const completed=status==='Completed'||status==='Verified';
    const due=String(row.due_date||periodKey).slice(0,10);
    const todayStr=getIstDateParts().dateStr;
    const dueMs=Date.parse(due+'T00:00:00Z')||0;
    const todayMs=Date.parse(todayStr+'T00:00:00Z')||0;
    const daysDiff=Math.round((todayMs-dueMs)/86400000);
    if (completed && daysDiff < 0) return json({success:false,error:'Cannot complete a future checklist period'},{status:409});
    // Every checklist frequency has the same one-calendar-day grace period.
    // Keep the real completion timestamp; the on-time flag carries the grace rule.
    const isBufferedOnTime=daysDiff>=0&&daysDiff<=1;
    const completedAt=action==='remark'?row.completed_at:completed?(row.completed_at||now):null;
    const onTime=completed?(row.completed_at?row.is_on_time:(data.isAdmin===true||isBufferedOnTime?1:0)):row.is_on_time;
    const remark=data.remark===undefined?row.remark:String(data.remark).trim(),remarkBy=data.remarkBy===undefined?row.remark_by:String(data.remarkBy);
    const remarkAt=data.remark===undefined?row.remark_at:now;
    // Period rows own checklist state; ordinary status changes leave the indexed
    // is_deleted column untouched and do not duplicate data in recurring_completions.
    const changeDeletion=dead||action==='revive';
    const sql=changeDeletion
      ? 'UPDATE recurring_period_rows SET status=?,completed_at=?,is_on_time=?,is_deleted=?,deleted_at=?,remark=?,remark_by=?,remark_at=?,updated_at=? WHERE template_id=? AND period_key=?'
      : 'UPDATE recurring_period_rows SET status=?,completed_at=?,is_on_time=?,remark=?,remark_by=?,remark_at=?,updated_at=? WHERE template_id=? AND period_key=?';
    const values=changeDeletion
      ? [status,completedAt,onTime??1,0,dead?now:null,remark,remarkBy,remarkAt,now,templateId,periodKey]
      : [status,completedAt,onTime??1,remark,remarkBy,remarkAt,now,templateId,periodKey];
    await env.DB.prepare(sql).bind(...values).run();
    if (status !== row.status || (completed && Number(onTime) !== Number(row.is_on_time))) await refreshChecklistMisSnapshot(env, row);
    return json({success:true,data:{templateId,periodKey,status,completed,completedAt,isOnTime:Number(onTime)===1,remark,remarkBy,remarkAt,dead,deadAt:dead?now:null,uncompleted:action==='uncomplete'}});
  }
  if (path === "/recurring/mis-counts" && req.method === 'GET') {
    const weekStart=url.searchParams.get('weekStart'),weekEnd=url.searchParams.get('weekEnd');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(weekStart||'')||!/^\d{4}-\d{2}-\d{2}$/.test(weekEnd||'')||weekStart>weekEnd)return json({success:false,error:'Invalid MIS week'},{status:400});
    const byName={};
    for(const row of await aggregatePeriods(env,weekStart,weekEnd,url.searchParams.get('fresh')==='true')){
      const key=normalizePersonName(row.name);if(!key)continue;
      const person=byName[key]??={name:row.name,department:row.department||'',planned:0,done:0,onTime:0,byCategory:{office:{planned:0,done:0,onTime:0},salon:{planned:0,done:0,onTime:0},weekly:{planned:0,done:0,onTime:0}}};
      const bucket=person.byCategory[row.source_kind||misCategoryKey(String(row.category||''),String(row.department||''),row.name)];
      for(const metric of ['planned','done','onTime']){person[metric]+=Number(row[metric]||0);bucket[metric]+=Number(row[metric]||0);}
    }
    return json({success:true,data:{weekStart,weekEnd,byName}});
  }
  return null;
}
__name(routeRecurring, "routeRecurring");
async function logFailure(env, url, req, status, detail) {
  try {
    await log(env, "ERROR", `${req.method} ${url.pathname} failed (${status}): ${String(detail || "").slice(0, 500)}`, {
      meta: { path: url.pathname, method: req.method, status },
    });
  } catch {}
}
__name(logFailure, "logFailure");
var index_default = {
  async fetch(req, env) {
    const wrappedEnv = { ...env, DB: wrapDb(env.DB) };
    const url = new URL(req.url);
    try {
      if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(wrappedEnv) });
      const authRoute = await routeAuth(req, wrappedEnv, url.pathname);
      if (authRoute) return new Response(authRoute.body, { status: authRoute.status, headers: { ...Object.fromEntries(authRoute.headers), ...corsHeaders(wrappedEnv) } });
      const devSite = await routeDevSite(req, wrappedEnv, url, constantTimeEqual);
      if (devSite) return devSite;
      const appUpdate = await routeAppUpdate(req, wrappedEnv, url);
      if (appUpdate) return appUpdate;
      if (!requireSecret(req, wrappedEnv)) return json({ success: false, error: "Unauthorized" }, { status: 401, headers: corsHeaders(wrappedEnv) });
      const cached=getCachedRead(req,url);
      if(cached)return new Response(cached.body,{status:cached.status,headers:{...Object.fromEntries(cached.headers),...corsHeaders(wrappedEnv)}});
      const response = await routeHelpdesk(req,wrappedEnv,url,{nextTaskId,taskFromRow,adjustTaskCount,ensureTaskCountsTable}) || await routeLifecycle(req,wrappedEnv,url,{nextTaskId,taskFromRow,revisionFromRow,resolveRecurringDefinition,buildMonthPeriodRows,periodRowId,adjustTaskCount,deleteRecurringDefinition,refreshDelegationForTaskChange}) || await routeTrash(req,wrappedEnv,url,{adjustTaskCount,refreshDelegationForTaskChange,refreshChecklistMisSnapshot,invalidateTemplates:()=>{activeTemplateIdsCache=null;}}) || await routeReadOptimizations(req,wrappedEnv,url,taskFromRow) || await routeUsers(req, wrappedEnv, url) || await routeDepartments(req, wrappedEnv, url) || await routeTasks(req, wrappedEnv, url) || await routeScores(req, wrappedEnv, url) || await routeRevisions(req, wrappedEnv, url) || await routeCrm(req, wrappedEnv, url) || await routeAutomations(req, wrappedEnv, url) || await routeMis(req, wrappedEnv, url) || await routeRecurring(req, wrappedEnv, url) || await routeChecklist(req, wrappedEnv, url) || await routeIdeas(req, wrappedEnv, url) || await routeDrafts(req, wrappedEnv, url) || await routeRecordings(req, wrappedEnv, url) || json({ success: false, error: "Not found" }, { status: 404 });
      if (response.status >= 500) {
        const cloned = response.clone();
        let detail = "";
        try { detail = (await cloned.json())?.error || ""; } catch {}
        await logFailure(wrappedEnv, url, req, response.status, detail);
      }
      if(req.method!=='GET'&&response.ok){invalidateReadCache(url.pathname);await syncCachedTasksFromMutation(req,url,response);}
      await cacheRead(req,url,response);
      return new Response(response.body, { status: response.status, headers: { ...Object.fromEntries(response.headers), ...corsHeaders(wrappedEnv) } });
    } catch (err) {
      await logFailure(wrappedEnv, url, req, 500, (err && err.stack) || (err && err.message) || String(err));
      return json({ success: false, error: "Internal server error" }, { status: 500, headers: corsHeaders(wrappedEnv) });
    }
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
