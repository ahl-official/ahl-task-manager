ALTER TABLE voiceup_issues RENAME TO helpdesk_issues;
ALTER TABLE voiceup_issue_history RENAME TO helpdesk_issue_history;
ALTER TABLE voiceup_device_tokens RENAME TO helpdesk_device_tokens;
ALTER TABLE voiceup_hr_sla_penalties RENAME TO helpdesk_hr_sla_penalties;

DROP INDEX IF EXISTS idx_voiceup_device_tokens_uid;
DROP INDEX IF EXISTS idx_voiceup_history_issue;
DROP INDEX IF EXISTS idx_voiceup_hr_penalties_hr_month;
DROP INDEX IF EXISTS idx_voiceup_issues_assigned_hr;
DROP INDEX IF EXISTS idx_voiceup_issues_hr_manager;
DROP INDEX IF EXISTS idx_voiceup_issues_idempotency;
DROP INDEX IF EXISTS idx_voiceup_issues_reporter;
DROP INDEX IF EXISTS idx_voiceup_issues_task_id;

CREATE INDEX IF NOT EXISTS idx_helpdesk_device_tokens_uid
  ON helpdesk_device_tokens (uid);
CREATE INDEX IF NOT EXISTS idx_helpdesk_history_issue
  ON helpdesk_issue_history (issue_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_helpdesk_hr_penalties_hr_month
  ON helpdesk_hr_sla_penalties (hr_uid, month_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_helpdesk_issues_assigned_hr
  ON helpdesk_issues (assigned_hr_uid, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_helpdesk_issues_hr_manager
  ON helpdesk_issues (hr_manager_uid, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_helpdesk_issues_idempotency
  ON helpdesk_issues (reporter_uid, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_helpdesk_issues_reporter
  ON helpdesk_issues (reporter_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_helpdesk_issues_task_id
  ON helpdesk_issues (task_id);

UPDATE app_settings
SET key = 'helpdesk_hr_penalty_activated_at'
WHERE key = 'voiceup_hr_penalty_activated_at';
