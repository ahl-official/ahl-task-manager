ALTER TABLE voiceup_issues ADD COLUMN idempotency_key TEXT;
ALTER TABLE voiceup_issues ADD COLUMN wa_notification_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE voiceup_issues ADD COLUMN wa_notification_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE voiceup_issues ADD COLUMN wa_last_error TEXT;
ALTER TABLE voiceup_issues ADD COLUMN wa_sent_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_voiceup_issues_idempotency
  ON voiceup_issues (reporter_uid, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
