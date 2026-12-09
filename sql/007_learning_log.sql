-- 007: learning log = everything the user marked as DONE (decided 2026-12-06).
-- Only ticked items count as learned: readings, videos, a finished quest, practice items set to "done".
-- The weekly plan gets this list so it never suggests the same material again and doesn't repeat learned topics.
-- (The ranking rule is unchanged: a skill in the last 2 plans is still pushed down, finished or not.)
-- Idempotent; run after 006.

CREATE TABLE IF NOT EXISTS learning_log (
  id          bigserial PRIMARY KEY,
  item_ref    text NOT NULL UNIQUE,          -- plan:<id>:<kind>:<md5> or practice:<id>
  kind        text NOT NULL CHECK (kind IN ('reading', 'video', 'quest', 'practice')),
  skill_id    bigint REFERENCES skills(id) ON DELETE SET NULL,
  title       text NOT NULL,
  url         text,
  plan_id     bigint REFERENCES weekly_plans(id) ON DELETE SET NULL,
  practice_id bigint REFERENCES skill_practice(id) ON DELETE SET NULL,
  details     jsonb,                         -- quest: summary + skill_ids; video: channel, minutes
  done_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_log_skill_idx ON learning_log (skill_id);

-- Plan items → log: plan_learning_items() / sync_plan_learning() and the plan_items trigger are in 012_plan_items.sql.

-- Practice / improve items: learned when set to "done"; removed again if changed back.
CREATE OR REPLACE FUNCTION skill_practice_learning() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'done' THEN
    INSERT INTO learning_log (item_ref, kind, skill_id, title, practice_id, details, done_at)
    SELECT 'practice:' || NEW.id, 'practice', NEW.skill_id,
           initcap(NEW.kind) || ': ' || k.name, NEW.id, jsonb_build_object('kind', NEW.kind), NEW.updated_at
    FROM skills k WHERE k.id = NEW.skill_id
    ON CONFLICT (item_ref) DO NOTHING;
  ELSE
    DELETE FROM learning_log WHERE item_ref = 'practice:' || NEW.id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS skill_practice_learning ON skill_practice;
CREATE TRIGGER skill_practice_learning AFTER INSERT OR UPDATE OF status ON skill_practice
  FOR EACH ROW EXECUTE FUNCTION skill_practice_learning();

-- Backfill (safe to re-run).
INSERT INTO learning_log (item_ref, kind, skill_id, title, practice_id, details, done_at)
SELECT 'practice:' || p.id, 'practice', p.skill_id, initcap(p.kind) || ': ' || k.name, p.id, jsonb_build_object('kind', p.kind), p.updated_at
FROM skill_practice p JOIN skills k ON k.id = p.skill_id WHERE p.status = 'done'
ON CONFLICT (item_ref) DO NOTHING;
