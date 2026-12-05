CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS voiceup_issues (
  id TEXT PRIMARY KEY,
  reporter_uid TEXT NOT NULL,
  reporter_name TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE,
  hr_manager_uid TEXT NOT NULL,
  assigned_hr_uid TEXT,
  assigned_hr_name TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Medium',
  status TEXT NOT NULL DEFAULT 'open',
  proposed_solution TEXT,
  rejection_reason TEXT,
  proposed_at TEXT,
  rejected_at TEXT,
  accepted_at TEXT,
  idempotency_key TEXT,
  wa_notification_status TEXT NOT NULL DEFAULT 'pending',
  wa_notification_attempts INTEGER NOT NULL DEFAULT 0,
  wa_last_error TEXT,
  wa_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_voiceup_issues_reporter ON voiceup_issues (reporter_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_voiceup_issues_hr_manager ON voiceup_issues (hr_manager_uid, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_voiceup_issues_assigned_hr ON voiceup_issues (assigned_hr_uid, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_voiceup_issues_task_id ON voiceup_issues (task_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_voiceup_issues_idempotency
  ON voiceup_issues (reporter_uid, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS voiceup_issue_history (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_voiceup_history_issue ON voiceup_issue_history (issue_id, created_at ASC);
