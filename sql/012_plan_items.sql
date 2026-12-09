-- 012: weekly plan content as tables instead of JSON documents (user request 2026-12-07).
--
--   weekly_plans        one row per week (+ candidates = snapshot of the ranked input, for review only)
--   weekly_plan_skills  the 3 skills of the week (rank, kind, why, weekly_goal)
--   plan_quests         the plan's quests: kind 'project' (big, with AI tools) and 'coding' (short, by hand, no AI)
--   plan_quest_skills   which skills a quest trains (real FKs)
--   plan_items          every list entry: quest steps / acceptance criteria / coding examples / constraints / concepts,
--                       and the plan's readings and videos. Tickable ones (step, criterion, reading, video) carry
--                       their own done_at – no more "tick = index into a JSON array".
--
-- The raw AI output stays in ai_results (as for every AI task); apply_weekly_plan() spreads it into these tables.
-- Regenerating a week replaces its quests/items (old ticks go with them); learning_log keeps what was already done.
-- Migration: an existing DB with the old JSON columns is converted once (content + ticks), then the columns and the
-- plan_progress table are dropped. Idempotent; run after 011 (setup runs all files in order).

-- ---------- tables ----------
ALTER TABLE weekly_plan_skills ADD COLUMN IF NOT EXISTS why text;
ALTER TABLE weekly_plan_skills ADD COLUMN IF NOT EXISTS weekly_goal text;

CREATE TABLE IF NOT EXISTS plan_quests (
  id                 bigserial PRIMARY KEY,
  plan_id            bigint NOT NULL REFERENCES weekly_plans(id) ON DELETE CASCADE,
  kind               text   NOT NULL CHECK (kind IN ('project', 'coding')),
  title              text   NOT NULL,
  -- project quest
  summary            text,
  deliverable        text,
  ai_workflow_angle  text,
  estimated_hours    numeric(5,1),
  -- coding quest
  language           text,
  language_skill_id  bigint REFERENCES skills(id) ON DELETE SET NULL,
  why_language       text,
  problem            text,
  function_signature text,
  file_name          text,
  target_lines       int,
  estimated_minutes  int,
  integration        text,
  UNIQUE (plan_id, kind),
  UNIQUE (id, plan_id),                                              -- target of plan_items' (quest_id, plan_id) FK
  CHECK (kind <> 'project' OR (summary IS NOT NULL AND deliverable IS NOT NULL)),
  CHECK (kind <> 'coding' OR (language IS NOT NULL AND problem IS NOT NULL AND function_signature IS NOT NULL
                              AND file_name IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS plan_quest_skills (
  quest_id  bigint NOT NULL REFERENCES plan_quests(id) ON DELETE CASCADE,
  skill_id  bigint NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  PRIMARY KEY (quest_id, skill_id)
);

CREATE TABLE IF NOT EXISTS plan_items (
  id           bigserial PRIMARY KEY,
  plan_id      bigint   NOT NULL REFERENCES weekly_plans(id) ON DELETE CASCADE,
  quest_id     bigint,                                               -- NULL = reading/video of the plan itself
  item_type    text     NOT NULL CHECK (item_type IN ('step', 'criterion', 'example', 'constraint', 'concept', 'reading', 'video')),
  position     smallint NOT NULL CHECK (position >= 0),               -- order in its list (readings + videos share one list)
  text         text     NOT NULL,                                     -- the entry; reading/video: title; example: input
  detail       text,                                                 -- reading/video: why; example: expected output
  url          text,
  skill_id     bigint REFERENCES skills(id) ON DELETE SET NULL,
  minutes      int,
  url_ok       boolean,                                              -- link check after the AI call (NULL = not checked)
  url_status   text,
  channel      text,                                                 -- videos (YouTube Data API)
  video_id     text,
  views        bigint,
  published    date,
  search_query text,
  done_at      timestamptz,                                          -- ticked on the website
  FOREIGN KEY (quest_id, plan_id) REFERENCES plan_quests(id, plan_id) ON DELETE CASCADE,   -- quest of the same plan
  UNIQUE NULLS NOT DISTINCT (plan_id, quest_id, item_type, position),
  CHECK ((item_type IN ('reading', 'video')) = (quest_id IS NULL)),
  CHECK (done_at IS NULL OR item_type IN ('step', 'criterion', 'reading', 'video')),         -- only these are tickable
  CHECK (item_type <> 'video' OR video_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS plan_items_plan_idx ON plan_items (plan_id);
CREATE INDEX IF NOT EXISTS plan_items_quest_idx ON plan_items (quest_id);

-- ---------- writing a plan ----------
-- AI skill ids arrive as strings; unknown / malformed ids become NULL instead of breaking the FK.
CREATE OR REPLACE FUNCTION plan_skill_ref(x text) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT id FROM skills WHERE x ~ '^\d{1,18}$' AND id = x::bigint
$$;

-- Inserts quests and items of one plan from the AI's plan object {quest, coding_quest?, reading}.
CREATE OR REPLACE FUNCTION insert_plan_content(pid bigint, plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE q jsonb := plan->'quest'; c jsonb := plan->'coding_quest'; qid bigint;
BEGIN
  IF q ? 'title' THEN
    INSERT INTO plan_quests (plan_id, kind, title, summary, deliverable, ai_workflow_angle, estimated_hours)
      VALUES (pid, 'project', q->>'title', coalesce(q->>'summary', ''), coalesce(q->>'deliverable', ''), q->>'ai_workflow_angle',
              (q->>'estimated_hours')::numeric)
      RETURNING id INTO qid;
    INSERT INTO plan_quest_skills (quest_id, skill_id)
      SELECT qid, plan_skill_ref(x) FROM jsonb_array_elements_text(coalesce(q->'skill_ids', '[]')) x
      WHERE plan_skill_ref(x) IS NOT NULL ON CONFLICT DO NOTHING;
    INSERT INTO plan_items (plan_id, quest_id, item_type, position, text)
      SELECT pid, qid, 'step', n - 1, x FROM jsonb_array_elements_text(coalesce(q->'steps', '[]')) WITH ORDINALITY t(x, n)
      UNION ALL
      SELECT pid, qid, 'criterion', n - 1, x FROM jsonb_array_elements_text(coalesce(q->'acceptance_criteria', '[]')) WITH ORDINALITY t(x, n);
  END IF;

  IF c ? 'title' THEN
    INSERT INTO plan_quests (plan_id, kind, title, language, language_skill_id, why_language, problem, function_signature,
                             file_name, target_lines, estimated_minutes, integration)
      VALUES (pid, 'coding', c->>'title', c->>'language', (SELECT id FROM skills WHERE lower(name) = lower(c->>'language')),
              c->>'why_language', c->>'problem', c->>'function_signature', c->>'file_name',
              (c->>'target_lines')::numeric::int, (c->>'estimated_minutes')::numeric::int, c->>'integration')
      RETURNING id INTO qid;
    INSERT INTO plan_items (plan_id, quest_id, item_type, position, text, detail)
      SELECT pid, qid, 'criterion', n - 1, x, NULL FROM jsonb_array_elements_text(coalesce(c->'acceptance_criteria', '[]')) WITH ORDINALITY t(x, n)
      UNION ALL
      SELECT pid, qid, 'constraint', n - 1, x, NULL FROM jsonb_array_elements_text(coalesce(c->'constraints', '[]')) WITH ORDINALITY t(x, n)
      UNION ALL
      SELECT pid, qid, 'concept', n - 1, x, NULL FROM jsonb_array_elements_text(coalesce(c->'concepts', '[]')) WITH ORDINALITY t(x, n)
      UNION ALL
      SELECT pid, qid, 'example', n - 1, e->>'input', e->>'output' FROM jsonb_array_elements(coalesce(c->'examples', '[]')) WITH ORDINALITY t(e, n);
  END IF;

  INSERT INTO plan_items (plan_id, item_type, position, text, detail, url, skill_id, minutes, url_ok, url_status,
                          channel, video_id, views, published, search_query)
    SELECT pid, CASE WHEN r->>'type' = 'video' THEN 'video' ELSE 'reading' END, n - 1,
           coalesce(r->>'title', r->>'url'), r->>'why', r->>'url', plan_skill_ref(r->>'skill_id'),
           round((r->>'minutes')::numeric)::int, (r->>'url_ok')::boolean, r->>'url_status',
           r->>'channel', r->>'video_id', (r->>'views')::numeric::bigint,
           CASE WHEN r->>'published' ~ '^\d{4}-\d{2}-\d{2}' THEN left(r->>'published', 10)::date END,
           r->>'query'
    FROM jsonb_array_elements(coalesce(plan->'reading', '[]')) WITH ORDINALITY t(r, n);
END $$;

-- ---------- one-time migration from the JSON columns ----------
DROP TRIGGER IF EXISTS weekly_plans_reset_progress ON weekly_plans;
DROP FUNCTION IF EXISTS weekly_plans_reset_progress();
DROP VIEW IF EXISTS plan_completion;
DROP VIEW IF EXISTS reminder_input;

DO $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'weekly_plans' AND column_name = 'quest') THEN
    RETURN;                                                          -- fresh install or already migrated
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'weekly_plans' AND column_name = 'coding_quest') THEN
    ALTER TABLE weekly_plans ADD COLUMN coding_quest jsonb;
  END IF;

  FOR r IN EXECUTE $q$ SELECT id, top_skills,
                              jsonb_build_object('quest', quest, 'coding_quest', coding_quest, 'reading', reading) AS plan
                       FROM weekly_plans $q$ LOOP
    IF NOT EXISTS (SELECT 1 FROM plan_quests WHERE plan_id = r.id) AND NOT EXISTS (SELECT 1 FROM plan_items WHERE plan_id = r.id) THEN
      PERFORM insert_plan_content(r.id, r.plan);
    END IF;
    UPDATE weekly_plan_skills ps SET why = t->>'why', weekly_goal = t->>'weekly_goal'
      FROM jsonb_array_elements(r.top_skills) t
      WHERE ps.plan_id = r.id AND ps.skill_id::text = t->>'skill_id';
  END LOOP;

  IF to_regclass('public.plan_progress') IS NOT NULL THEN
    -- old ticks: (item_type, idx) → the item at that position (coding = coding-quest criteria; reading = readings + videos)
    EXECUTE $q$
      UPDATE plan_items i SET done_at = p.done_at
      FROM plan_progress p
      LEFT JOIN plan_quests q ON q.plan_id = p.plan_id AND q.kind = CASE WHEN p.item_type = 'coding' THEN 'coding' ELSE 'project' END
      WHERE i.plan_id = p.plan_id AND i.position = p.idx
        AND (   (p.item_type IN ('step', 'criterion') AND i.quest_id = q.id AND i.item_type = p.item_type)
             OR (p.item_type = 'coding' AND i.quest_id = q.id AND i.item_type = 'criterion')
             OR (p.item_type = 'reading' AND i.quest_id IS NULL AND i.item_type IN ('reading', 'video'))) $q$;
    DROP TABLE plan_progress CASCADE;                                -- with its learning-log trigger
  END IF;

  ALTER TABLE weekly_plans DROP COLUMN top_skills, DROP COLUMN quest, DROP COLUMN reading, DROP COLUMN coding_quest;
END $$;
DROP FUNCTION IF EXISTS plan_progress_learning();

-- ---------- AI apply ----------
-- payload = {week_start, model, candidates:[{id, kind, ...}], plan:{top_skills, quest, coding_quest, reading}}
-- The AI may only pick skills from the candidate list; otherwise the plan is rejected (apply_error) and retried.
CREATE OR REPLACE FUNCTION apply_weekly_plan(p jsonb) RETURNS void AS $$
DECLARE pid bigint; bad text;
BEGIN
  SELECT string_agg(t->>'skill_id', ',') INTO bad
    FROM jsonb_array_elements(p->'plan'->'top_skills') t
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p->'candidates') c WHERE c->>'id' = t->>'skill_id');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'weekly plan picked skills outside the candidates: %', bad; END IF;
  IF jsonb_array_length(p->'plan'->'top_skills') <> 3 THEN RAISE EXCEPTION 'weekly plan must have exactly 3 top skills'; END IF;
  IF NOT (p->'plan'->'quest' ? 'title') THEN RAISE EXCEPTION 'weekly plan has no quest'; END IF;

  INSERT INTO weekly_plans (week_start, candidates, model)
    VALUES ((p->>'week_start')::date, p->'candidates', p->>'model')
  ON CONFLICT (week_start) DO UPDATE
    SET candidates = EXCLUDED.candidates, model = EXCLUDED.model, created_at = now()
  RETURNING id INTO pid;

  -- regenerated week: new content, old ticks go with the old items (learning_log keeps what was done)
  DELETE FROM plan_items WHERE plan_id = pid;
  DELETE FROM plan_quests WHERE plan_id = pid;
  DELETE FROM weekly_plan_skills WHERE plan_id = pid;

  INSERT INTO weekly_plan_skills (plan_id, skill_id, rank, kind, why, weekly_goal)
    SELECT pid, (t->>'skill_id')::bigint, o::smallint, c->>'kind', t->>'why', t->>'weekly_goal'
    FROM jsonb_array_elements(p->'plan'->'top_skills') WITH ORDINALITY AS x(t, o)
    JOIN jsonb_array_elements(p->'candidates') c ON c->>'id' = t->>'skill_id';

  PERFORM insert_plan_content(pid, p->'plan');

  -- improve / practice picks become tracked practice items (new skills keep their status; the user moves them via the website)
  INSERT INTO skill_practice (skill_id, kind)
    SELECT ps.skill_id, ps.kind FROM weekly_plan_skills ps
    WHERE ps.plan_id = pid AND ps.kind IN ('improve','practice')
  ON CONFLICT (skill_id) WHERE status IN ('open','in_progress') DO NOTHING;
END $$ LANGUAGE plpgsql;

-- ---------- learning log ----------
-- Every item of a plan that would count as learned, with done = whether it is ticked right now.
-- Readings/videos: their own tick. Project quest: ALL steps or ALL acceptance criteria ticked.
-- Coding quest: ALL its acceptance criteria ticked (skill = the language). item_ref format unchanged since 007.
CREATE OR REPLACE FUNCTION plan_learning_items(p_plan bigint)
RETURNS TABLE (item_ref text, kind text, skill_id bigint, title text, url text, details jsonb, done boolean, done_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT 'plan:' || i.plan_id || ':' || i.item_type || ':' || md5(coalesce(i.url, i.text)),
         i.item_type, i.skill_id, i.text, i.url,
         CASE WHEN i.item_type = 'video' THEN jsonb_build_object('channel', i.channel, 'minutes', i.minutes) END,
         i.done_at IS NOT NULL, i.done_at
  FROM plan_items i
  WHERE i.plan_id = p_plan AND i.item_type IN ('reading', 'video')
  UNION ALL
  SELECT 'plan:' || q.plan_id || ':quest:' || md5(q.title),
         'quest',
         (SELECT qs.skill_id FROM plan_quest_skills qs
            LEFT JOIN weekly_plan_skills ps ON ps.plan_id = q.plan_id AND ps.skill_id = qs.skill_id
          WHERE qs.quest_id = q.id ORDER BY ps.rank NULLS LAST, qs.skill_id LIMIT 1),
         q.title, NULL,
         jsonb_build_object('summary', q.summary,
                            'skill_ids', (SELECT jsonb_agg(qs.skill_id::text) FROM plan_quest_skills qs WHERE qs.quest_id = q.id)),
         (t.steps > 0 AND t.steps_done = t.steps) OR (t.crit > 0 AND t.crit_done = t.crit),
         t.last_tick
  FROM plan_quests q
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE item_type = 'step')                           AS steps,
           count(*) FILTER (WHERE item_type = 'step' AND done_at IS NOT NULL)      AS steps_done,
           count(*) FILTER (WHERE item_type = 'criterion')                        AS crit,
           count(*) FILTER (WHERE item_type = 'criterion' AND done_at IS NOT NULL) AS crit_done,
           max(done_at)                                                         AS last_tick
    FROM plan_items WHERE quest_id = q.id
  ) t
  WHERE q.plan_id = p_plan AND q.kind = 'project'
  UNION ALL
  SELECT 'plan:' || q.plan_id || ':coding:' || md5(q.title),
         'coding',
         coalesce(q.language_skill_id, (SELECT k.id FROM skills k WHERE lower(k.name) = lower(q.language))),
         q.title || ' (' || q.language || ', no AI)', NULL,
         jsonb_build_object('language', q.language,
                            'concepts', (SELECT jsonb_agg(c.text ORDER BY c.position) FROM plan_items c
                                         WHERE c.quest_id = q.id AND c.item_type = 'concept')),
         t.crit > 0 AND t.crit_done = t.crit,
         t.last_tick
  FROM plan_quests q
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE item_type = 'criterion')                        AS crit,
           count(*) FILTER (WHERE item_type = 'criterion' AND done_at IS NOT NULL) AS crit_done,
           max(done_at)                                                         AS last_tick
    FROM plan_items WHERE quest_id = q.id
  ) t
  WHERE q.plan_id = p_plan AND q.kind = 'coding';
$$;

-- Bring the log in line with the plan's current ticks. Items of a plan's CURRENT content are added/removed with
-- their ticks; items from before a regeneration are no longer in the plan, so they stay logged (you did them).
CREATE OR REPLACE FUNCTION sync_plan_learning(p_plan bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM learning_log l
  USING plan_learning_items(p_plan) i
  WHERE l.item_ref = i.item_ref AND NOT i.done;

  INSERT INTO learning_log (item_ref, kind, skill_id, title, url, plan_id, details, done_at)
  SELECT i.item_ref, i.kind, i.skill_id, i.title, i.url, p_plan, i.details, coalesce(i.done_at, now())
  FROM plan_learning_items(p_plan) i
  WHERE i.done
  ON CONFLICT (item_ref) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION plan_items_learning() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sync_plan_learning(NEW.plan_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS plan_items_learning ON plan_items;
CREATE TRIGGER plan_items_learning AFTER UPDATE OF done_at ON plan_items
  FOR EACH ROW WHEN (OLD.done_at IS DISTINCT FROM NEW.done_at) EXECUTE FUNCTION plan_items_learning();

-- ---------- views ----------
-- Done / total tickable items per plan (History page).
CREATE VIEW plan_completion AS
  SELECT w.id AS plan_id, w.week_start,
         count(i.id) FILTER (WHERE i.item_type IN ('step', 'criterion', 'reading', 'video'))::int AS total,
         count(i.done_at)::int                                                                  AS done
  FROM weekly_plans w LEFT JOIN plan_items i ON i.plan_id = w.id
  GROUP BY w.id, w.week_start;

-- Discord reminder input (prompts/discord-remind.js): this week's plan (week = Sunday..Saturday, Israel time), its
-- tickable items and today's weekday (1 = Monday … 7 = Sunday). Always one row; plan_id is NULL without a plan.
-- items[].grp: step / criterion (project quest), coding (coding-quest criteria), reading (readings + videos).
CREATE VIEW reminder_input AS
WITH wk AS (
  SELECT (date_trunc('week', (now() AT TIME ZONE 'Asia/Jerusalem')::date + 1) - interval '1 day')::date AS week_start,
         extract(isodow FROM now() AT TIME ZONE 'Asia/Jerusalem')::int AS isodow
)
SELECT w.id AS plan_id, wk.week_start::text AS week_start, wk.isodow,
       pq.title AS quest_title, cq.title AS coding_title, cq.language AS coding_language,
       coalesce((SELECT json_agg(json_build_object(
                          'grp', CASE WHEN i.quest_id IS NULL THEN 'reading' WHEN i.quest_id = cq.id THEN 'coding' ELSE i.item_type END,
                          'type', i.item_type, 'text', i.text, 'url', i.url, 'minutes', i.minutes, 'done', i.done_at IS NOT NULL)
                        ORDER BY i.position)
                 FROM plan_items i
                 WHERE i.plan_id = w.id AND i.item_type IN ('step', 'criterion', 'reading', 'video')), '[]'::json) AS items
FROM wk
LEFT JOIN weekly_plans w ON w.week_start = wk.week_start
LEFT JOIN plan_quests pq ON pq.plan_id = w.id AND pq.kind = 'project'
LEFT JOIN plan_quests cq ON cq.plan_id = w.id AND cq.kind = 'coding';

-- Backfill / re-sync the log (safe to re-run).
SELECT sync_plan_learning(id) FROM weekly_plans;
