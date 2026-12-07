CREATE TABLE IF NOT EXISTS voiceup_hr_sla_penalties (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL UNIQUE,
  hr_uid TEXT NOT NULL,
  hr_name TEXT NOT NULL,
  original_deadline TEXT NOT NULL,
  effective_deadline TEXT NOT NULL,
  expired_at TEXT NOT NULL,
  penalty_points INTEGER NOT NULL DEFAULT 3,
  month_key TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'Help Desk SLA expired',
  status TEXT NOT NULL DEFAULT 'applied',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_voiceup_hr_penalties_hr_month
  ON voiceup_hr_sla_penalties (hr_uid, month_key, created_at DESC);

INSERT OR IGNORE INTO app_settings (key, value, updated_by, updated_at)
VALUES (
  'voiceup_hr_penalty_activated_at',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  'system',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);
