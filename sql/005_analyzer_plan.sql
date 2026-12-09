-- 005: skill analyzer (ease per skill, priorities) + weekly plan. Idempotent; run after 004.

-- How easy each skill is for the user, rated by AI against the CURRENT resume.
-- Pending (in ai_backlog) when a candidate skill has no row, or its row is for an older resume.
CREATE TABLE IF NOT EXISTS skill_assessment (
  skill_id    bigint PRIMARY KEY REFERENCES skills(id) ON DELETE CASCADE,
  resume_id   bigint REFERENCES resume(id) ON DELETE SET NULL,
  ease        smallint NOT NULL CHECK (ease BETWEEN 1 AND 5),   -- 5 = a few days given the background, 1 = months / big prerequisites
  note        text,
  model       text,
  assessed_at timestamptz NOT NULL DEFAULT now()
);

-- Practice / improve items for skills the user already has (tracked apart from the new-skill statuses).
CREATE TABLE IF NOT EXISTS skill_practice (
  id          bigserial PRIMARY KEY,
  skill_id    bigint NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('practice','improve')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','dismissed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS skill_practice_active_uq ON skill_practice (skill_id) WHERE status IN ('open','in_progress');

CREATE TABLE IF NOT EXISTS weekly_plans (
  id          bigserial PRIMARY KEY,
  week_start  date NOT NULL UNIQUE,           -- Sunday that starts the Israeli work week the plan is for
  candidates  jsonb,                          -- snapshot of the ranked list the AI chose from (for review only)
  model       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS weekly_plan_skills (
  plan_id   bigint NOT NULL REFERENCES weekly_plans(id) ON DELETE CASCADE,
  skill_id  bigint NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  rank      smallint NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('learn','improve','practice')),
  why         text,                           -- why the AI picked it
  weekly_goal text,                           -- what "done this week" means for this skill
  PRIMARY KEY (plan_id, skill_id)
);

-- Latest resume (the one assessments must match).
CREATE OR REPLACE VIEW current_resume AS
  SELECT * FROM resume ORDER BY updated_at DESC, id DESC LIMIT 1;

-- Skills worth ranking: asked for by at least one company, not strong on the resume,
-- not rejected / postponed / done_learning, no finished or dismissed practice item.
CREATE OR REPLACE VIEW skill_candidates AS
  SELECT d.*,
         CASE WHEN d.resume_level IS NULL THEN 'learn'
              WHEN d.resume_level = 'basic' THEN 'improve'
              ELSE 'practice' END AS kind
  FROM skill_demand d
  WHERE d.companies_all > 0
    AND coalesce(d.resume_level, '') <> 'strong'
    AND d.status NOT IN ('rejected','postponed','done_learning')
    AND NOT (d.status = 'already_known' AND d.resume_level IS NULL)       -- user marked known but not on resume: no gap
    AND NOT EXISTS (SELECT 1 FROM skill_practice p
                    WHERE p.skill_id = d.id AND p.status IN ('done','dismissed')
                      AND p.updated_at > now() - interval '60 days');

-- Ranking: demand × gap × ease × (1 + ai_workflow_relevance)
--   demand = companies_all + companies_relevant (junior-relevant companies count double), normalized to 0–1
--   gap    = not on resume 1.0 · basic 0.6 · working 0.3
--   ease   = ease/5 (unassessed → 0.6 and ease_assessed = false)
--   recency: ×0.3 if the skill was in one of the last 2 plans and the user has not set it to 'learning'
DROP VIEW IF EXISTS skill_priorities CASCADE;   -- later views may depend on it: re-run 006–009 after 005 (setup does)
CREATE VIEW skill_priorities AS
  WITH c AS (
    SELECT c.*, (c.companies_all + c.companies_relevant)::numeric AS demand_raw,
           CASE c.kind WHEN 'learn' THEN 1.0 WHEN 'improve' THEN 0.6 ELSE 0.3 END AS gap,
           a.ease, a.note AS ease_note, (a.skill_id IS NOT NULL AND a.resume_id = (SELECT id FROM current_resume)) AS ease_assessed
    FROM skill_candidates c LEFT JOIN skill_assessment a ON a.skill_id = c.id
  ), recent AS (
    SELECT DISTINCT ps.skill_id FROM weekly_plan_skills ps
    WHERE ps.plan_id IN (SELECT id FROM weekly_plans ORDER BY week_start DESC LIMIT 2)
  )
  SELECT c.id, c.name, c.category, c.kind, c.status, c.resume_level, c.ai_workflow_relevance,
         c.companies_all, c.companies_relevant, c.jobs_all, c.jobs_required,
         round(c.demand_raw / NULLIF(max(c.demand_raw) OVER (), 0), 3)        AS demand,
         c.gap, c.ease, c.ease_note, c.ease_assessed,
         (c.id IN (SELECT skill_id FROM recent) AND c.status <> 'learning')     AS recently_planned,
         round(  c.demand_raw / NULLIF(max(c.demand_raw) OVER (), 0)
               * c.gap
               * coalesce(c.ease, 3) / 5.0
               * (1 + c.ai_workflow_relevance)
               * CASE WHEN c.id IN (SELECT skill_id FROM recent) AND c.status <> 'learning' THEN 0.3 ELSE 1 END, 4) AS score
  FROM c
  ORDER BY score DESC, c.companies_all DESC, c.name;

-- AI apply: ease ratings. payload = {resume_id, model, results:[{id, ease, note}]}
CREATE OR REPLACE FUNCTION apply_skill_ease(p jsonb) RETURNS void AS $$
BEGIN
  INSERT INTO skill_assessment (skill_id, resume_id, ease, note, model, assessed_at)
    SELECT (x->>'id')::bigint, (p->>'resume_id')::bigint, LEAST(5, GREATEST(1, (x->>'ease')::int)), left(x->>'note', 200), p->>'model', now()
    FROM jsonb_array_elements(p->'results') x
    WHERE EXISTS (SELECT 1 FROM skills WHERE id = (x->>'id')::bigint)
  ON CONFLICT (skill_id) DO UPDATE
    SET resume_id = EXCLUDED.resume_id, ease = EXCLUDED.ease, note = EXCLUDED.note, model = EXCLUDED.model, assessed_at = now();
END $$ LANGUAGE plpgsql;

-- The plan content (quests, steps, criteria, readings, videos) and apply_weekly_plan() are in 012_plan_items.sql.

-- Weekly plan slot: Friday 08:00 Asia/Jerusalem (after Thursday 16:00 intake + hourly AI processing).
-- week_start = the Sunday after the slot. Plan is pending until weekly_plans has a row for that week.
CREATE OR REPLACE VIEW weekly_plan_slot AS
  WITH t AS (SELECT now() AT TIME ZONE 'Asia/Jerusalem' AS local_now),
  s AS (
    SELECT CASE WHEN date_trunc('week', local_now) + interval '4 days 8 hours' <= local_now
                THEN date_trunc('week', local_now) + interval '4 days 8 hours'
                ELSE date_trunc('week', local_now) - interval '2 days 16 hours' END AS slot_local
    FROM t)
  SELECT slot_local AT TIME ZONE 'Asia/Jerusalem' AS slot, (slot_local::date + 2) AS week_start,
         EXISTS (SELECT 1 FROM weekly_plans w WHERE w.week_start = slot_local::date + 2) AS done
  FROM s;

-- All pending AI work (one row per task).
DROP VIEW IF EXISTS ai_backlog CASCADE;   -- 008 (missed_runs) depends on it: re-run 006–009 after 005 (setup does)
CREATE VIEW ai_backlog AS
  SELECT 'job_screening' AS task, count(*) AS pending
    FROM jobs j LEFT JOIN job_screening s ON s.job_id = j.id WHERE s.job_id IS NULL
  UNION ALL
  SELECT 'job_skills', count(*)
    FROM jobs j JOIN job_screening s ON s.job_id = j.id WHERE j.processed_at IS NULL AND s.role_type <> 'non_dev'
  UNION ALL
  SELECT 'skill_ease', count(*)
    FROM skill_candidates c LEFT JOIN skill_assessment a ON a.skill_id = c.id
    WHERE a.skill_id IS NULL OR a.resume_id IS DISTINCT FROM (SELECT id FROM current_resume)
  UNION ALL
  SELECT 'weekly_plan', count(*) FROM weekly_plan_slot WHERE NOT done;
