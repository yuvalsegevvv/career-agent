-- One row always. should_run: this week's plan is missing, Thursday's intake ran (or the slot is >24h old),
-- the rest of the AI backlog is empty (or >24h old), a resume exists, and no failed try in the last 3h.
SELECT s.week_start, s.slot,
  (NOT s.done
   AND EXISTS (SELECT 1 FROM current_resume)
   AND (now() > s.slot + interval '24 hours' OR (
        EXISTS (SELECT 1 FROM automation_runs WHERE task = 'job_intake' AND status = 'success' AND started_at >= s.slot - interval '16 hours')
        AND (SELECT coalesce(sum(pending), 0) FROM ai_backlog WHERE task <> 'weekly_plan') = 0))
   AND coalesce((SELECT max(started_at) FROM automation_runs WHERE task = 'weekly_plan' AND status = 'failed'), '-infinity') < now() - interval '3 hours'
  ) AS should_run
FROM weekly_plan_slot s;
