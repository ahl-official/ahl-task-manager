ALTER TABLE voiceup_issues ADD COLUMN sla_hours INTEGER NOT NULL DEFAULT 24;
ALTER TABLE voiceup_issues ADD COLUMN resolution_deadline TEXT;
ALTER TABLE voiceup_issues ADD COLUMN sla_remaining_seconds INTEGER;
ALTER TABLE voiceup_issues ADD COLUMN sla_paused_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE voiceup_issues ADD COLUMN sla_timer_state TEXT NOT NULL DEFAULT 'running';
ALTER TABLE voiceup_issues ADD COLUMN sla_paused_at TEXT;
ALTER TABLE voiceup_issues ADD COLUMN sla_resumed_at TEXT;
ALTER TABLE voiceup_issues ADD COLUMN push_issue_created_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE voiceup_issues ADD COLUMN push_solution_status TEXT NOT NULL DEFAULT 'idle';
ALTER TABLE voiceup_issues ADD COLUMN push_rejected_status TEXT NOT NULL DEFAULT 'idle';
ALTER TABLE voiceup_issues ADD COLUMN push_accepted_status TEXT NOT NULL DEFAULT 'idle';
ALTER TABLE voiceup_issues ADD COLUMN deleted_at TEXT;
ALTER TABLE voiceup_issues ADD COLUMN deleted_by TEXT;

CREATE TABLE IF NOT EXISTS voiceup_device_tokens (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'android',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_voiceup_device_tokens_uid
  ON voiceup_device_tokens (uid);
