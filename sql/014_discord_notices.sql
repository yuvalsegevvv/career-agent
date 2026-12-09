-- 014: Discord notices (review fixes 2026-12-08).
--   1. The new weekly plan is posted to Discord as soon as it is made (user: "send in discord the weekly plan as soon
--      as it is made") – top 3 skills, the quest, the coding quest, readings and videos. A regenerated plan is posted
--      again (marked "updated").
--   2. A task that FAILED 3 runs in a row (Claude logged out, Gmail app password revoked, backup failing, …) is
--      posted once per failure streak, so a silent failure gets noticed. A success ends the streak.
-- Workflow "Discord notices" sends what `notices_pending` lists; it is called by the weekly plan (right after a
-- plan is saved) and by the catch-up check (every 10 min → retries and failure alerts).
-- Discord not configured → notices are marked sent=false (no flood when it is set up later).
-- Idempotent; run after 013.

CREATE TABLE IF NOT EXISTS discord_notices (
  id       bigserial PRIMARY KEY,
  kind     text NOT NULL CHECK (kind IN ('weekly_plan', 'failure')),
  ref      text NOT NULL,                 -- plan:<id>:<created epoch>  |  fail:<task>:<first failed run id>
  sent     boolean NOT NULL,              -- false = Discord was not configured, only marked as handled
  sent_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, ref)
);

-- Current failure streak per task: failed runs after the task's last success.
-- 'started' rows are ignored; Discord's own failures are excluded (alerting them via Discord makes no sense).
CREATE OR REPLACE VIEW failure_streaks AS
WITH r AS (
  SELECT id, task, status, started_at, error,
         max(id) FILTER (WHERE status = 'success') OVER (PARTITION BY task) AS last_ok
  FROM automation_runs
  WHERE status IN ('success', 'failed') AND task <> 'discord_notice'
)
SELECT task, min(id) AS first_id, count(*)::int AS fails, min(started_at) AS first_at, max(started_at) AS last_at,
       (array_agg(error ORDER BY id DESC))[1] AS last_error
FROM r
WHERE status = 'failed' AND id > coalesce(last_ok, 0)
GROUP BY task;

CREATE OR REPLACE VIEW notices_pending AS
WITH latest AS (SELECT * FROM weekly_plans ORDER BY created_at DESC LIMIT 1),
plan AS (
  SELECT p.*, 'plan:' || p.id || ':' || floor(extract(epoch FROM p.created_at))::bigint AS ref FROM latest p
  WHERE p.created_at > now() - interval '3 days'
)
SELECT 'weekly_plan'::text AS kind, p.ref,
  jsonb_build_object(
    'plan_id', p.id,
    'week_start', p.week_start,
    'updated', EXISTS (SELECT 1 FROM discord_notices n WHERE n.kind = 'weekly_plan' AND n.ref LIKE 'plan:' || p.id || ':%'),
    'skills', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'kind', ws.kind, 'why', ws.why, 'goal', ws.weekly_goal)
                                          ORDER BY ws.rank), '[]')
               FROM weekly_plan_skills ws JOIN skills s ON s.id = ws.skill_id WHERE ws.plan_id = p.id),
    'quest', (SELECT jsonb_build_object('title', q.title, 'summary', q.summary, 'deliverable', q.deliverable,
                                        'hours', q.estimated_hours,
                                        'steps', (SELECT count(*) FROM plan_items i WHERE i.quest_id = q.id AND i.item_type = 'step'))
              FROM plan_quests q WHERE q.plan_id = p.id AND q.kind = 'project'),
    'coding', (SELECT jsonb_build_object('title', q.title, 'language', q.language, 'minutes', q.estimated_minutes)
               FROM plan_quests q WHERE q.plan_id = p.id AND q.kind = 'coding'),
    'readings', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', i.text, 'url', i.url, 'minutes', i.minutes) ORDER BY i.position), '[]')
                 FROM plan_items i WHERE i.plan_id = p.id AND i.item_type = 'reading'),
    'videos', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', i.text, 'url', i.url, 'channel', i.channel, 'minutes', i.minutes) ORDER BY i.position), '[]')
               FROM plan_items i WHERE i.plan_id = p.id AND i.item_type = 'video')
  ) AS payload,
  p.created_at AS at
FROM plan p
WHERE NOT EXISTS (SELECT 1 FROM discord_notices n WHERE n.kind = 'weekly_plan' AND n.ref = p.ref)
UNION ALL
SELECT 'failure', 'fail:' || f.task || ':' || f.first_id,
  jsonb_build_object('task', f.task, 'fails', f.fails, 'first_at', f.first_at, 'last_at', f.last_at, 'last_error', left(f.last_error, 500)),
  f.last_at
FROM failure_streaks f
WHERE f.fails >= 3
  AND NOT EXISTS (SELECT 1 FROM discord_notices n WHERE n.kind = 'failure' AND n.ref = 'fail:' || f.task || ':' || f.first_id);
