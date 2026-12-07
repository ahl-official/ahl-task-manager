-- Composite indexes keep member All Tasks pages bounded as task history grows.
CREATE INDEX IF NOT EXISTS idx_tasks_member_all_page
  ON tasks_current (assigned_to, COALESCE(created_at, '') DESC, task_id DESC)
  WHERE status!='Deleted'
    AND LOWER(TRIM(COALESCE(category,''))) NOT IN ('daily','weekly','monthly','daily task','weekly task','monthly task');

CREATE INDEX IF NOT EXISTS idx_recurring_member_page
  ON recurring_templates (assigned_to, COALESCE(created_at, '') DESC, id DESC)
  WHERE is_active=1;

-- Use the display-name fallback only for active legacy templates that have no assigned UID.
CREATE INDEX IF NOT EXISTS idx_recurring_member_name_page
  ON recurring_templates (LOWER(TRIM(assigned_to_name)), COALESCE(created_at, '') DESC, id DESC)
  WHERE is_active=1 AND COALESCE(assigned_to,'')='';
