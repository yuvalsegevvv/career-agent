-- 008: catch up missed scheduled runs (user request 2026-12-07).
-- If the PC was off/asleep or Docker wasn't running at a pipeline slot (Sun–Thu 10:30 / 16:00 Israel time),
-- the "Catch-up check" workflow (n8n start + every 10 min, database only) runs the pipeline ONCE as soon as it can –
-- several missed slots in a row still mean one run, because one scan after the latest slot covers them all
-- (the scan window is "since the last successful scan").
-- If only the Friday 08:00 plan was missed, it runs the weekly plan (its own gate still decides).
-- Idempotent; run after 007.

CREATE OR REPLACE VIEW missed_runs AS
WITH il AS (SELECT now() AT TIME ZONE 'Asia/Jerusalem' AS t),
slots AS (                                         -- pipeline slots of the last 8 days, as timestamptz
  SELECT (d + v.tm) AT TIME ZONE 'Asia/Jerusalem' AS slot
  FROM il,
       generate_series(date_trunc('day', il.t) - interval '8 days', date_trunc('day', il.t), interval '1 day') AS d,
       (VALUES (time '10:30'), (time '16:00')) AS v(tm)
  WHERE extract(dow FROM d) BETWEEN 0 AND 4
),
last_slot AS (                                     -- 3 min grace: the scheduled run itself logs "started" first
  SELECT max(slot) AS slot FROM slots WHERE slot <= now() - interval '3 minutes'
),
p AS (
  SELECT max(started_at) FILTER (WHERE details->>'scan' = 'true') AS last_scan,
         max(started_at) FILTER (WHERE status = 'started')         AS last_start,
         max(started_at) FILTER (WHERE status <> 'started')        AS last_end
  FROM automation_runs WHERE task = 'pipeline'
),
plan AS (                                          -- same rule as the weekly-plan workflow's gate
  SELECT s.week_start, s.slot,
    (NOT s.done
     AND EXISTS (SELECT 1 FROM current_resume)
     AND (now() > s.slot + interval '24 hours' OR (
          EXISTS (SELECT 1 FROM automation_runs WHERE task = 'job_intake' AND status = 'success' AND started_at >= s.slot - interval '16 hours')
          AND (SELECT coalesce(sum(pending), 0) FROM ai_backlog WHERE task <> 'weekly_plan') = 0))
     AND coalesce((SELECT max(started_at) FROM automation_runs WHERE task = 'weekly_plan' AND status = 'failed'), '-infinity') < now() - interval '3 hours'
    ) AS due
  FROM weekly_plan_slot s
)
SELECT ls.slot                                                         AS last_pipeline_slot,
       p.last_scan,
       coalesce(p.last_start > coalesce(p.last_end, '-infinity') AND p.last_start > now() - interval '30 minutes', false) AS pipeline_running,   -- false (not NULL) on a fresh install
       (ls.slot IS NOT NULL AND coalesce(p.last_scan, '-infinity') < ls.slot)                            AS pipeline_missed,
       plan.slot                                                       AS plan_slot,
       plan.due                                                        AS plan_due
FROM last_slot ls, p, plan;
