-- 006: tables/views for the website. Idempotent; run after 005.

-- Plan ticks (done_at on plan_items) and the plan_completion view are in 012_plan_items.sql.

-- skill_practice.updated_at follows status changes (used by skill_candidates' 60-day rule).
CREATE OR REPLACE FUNCTION skill_practice_touch() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS skill_practice_touch ON skill_practice;
CREATE TRIGGER skill_practice_touch BEFORE UPDATE ON skill_practice
  FOR EACH ROW EXECUTE FUNCTION skill_practice_touch();
