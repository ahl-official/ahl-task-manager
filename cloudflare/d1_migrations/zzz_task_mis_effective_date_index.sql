-- Match the live one-time MIS query's status predicate so D1 can use the
-- effective-date expression index instead of scanning the assignee/status index.
CREATE INDEX IF NOT EXISTS idx_tasks_mis_effective_date_v2
  ON tasks_current (
    date(COALESCE(NULLIF(delayed_date,''),NULLIF(end_date,''),NULLIF(start_date,''),NULLIF(completed_at,'')),'+5 hours','+30 minutes')
  )
  WHERE status NOT IN ('Deleted','Dead')
    AND LOWER(COALESCE(category,'')) NOT IN ('daily','weekly','monthly');
