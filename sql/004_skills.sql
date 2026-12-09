-- Skills knowledge base, resume, job↔skill links, and the function that applies AI results. Idempotent.
-- Run: docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d career' < sql/004_skills.sql

-- Every identified skill, with a progression status (for NEW skills: up_to_learn … already_known).
CREATE TABLE IF NOT EXISTS skills (
  id                     bigserial PRIMARY KEY,
  name                   text NOT NULL,                       -- canonical display name, e.g. "PostgreSQL"
  category               text,                                -- language / framework / cloud_devops / database / tool / practice / ai_workflow / domain / concept
  ai_workflow_relevance  smallint CHECK (ai_workflow_relevance BETWEEN 0 AND 3),
  status                 text NOT NULL DEFAULT 'up_to_learn'
                         CHECK (status IN ('up_to_learn','learning','done_learning','postponed','rejected','already_known')),
  status_updated_at      timestamptz NOT NULL DEFAULT now(),
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS skills_name_uq ON skills (lower(name));

-- Status history (filled by trigger).
CREATE TABLE IF NOT EXISTS skill_events (
  id          bigserial PRIMARY KEY,
  skill_id    bigint NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  from_status text,
  to_status   text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  source      text                                            -- 'resume', 'job_skills', 'user', ...
);
CREATE OR REPLACE FUNCTION skills_status_event() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO skill_events (skill_id, from_status, to_status, source) VALUES (NEW.id, NULL, NEW.status, current_setting('career.source', true));
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_updated_at := now();
    INSERT INTO skill_events (skill_id, from_status, to_status, source) VALUES (NEW.id, OLD.status, NEW.status, current_setting('career.source', true));
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS skills_status_event_ins ON skills;
DROP TRIGGER IF EXISTS skills_status_event_upd ON skills;
CREATE TRIGGER skills_status_event_ins AFTER INSERT ON skills FOR EACH ROW EXECUTE FUNCTION skills_status_event();
CREATE TRIGGER skills_status_event_upd BEFORE UPDATE ON skills FOR EACH ROW EXECUTE FUNCTION skills_status_event();

-- Which job asks for which skill.
CREATE TABLE IF NOT EXISTS job_skills (
  job_id      bigint NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  skill_id    bigint NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  importance  text NOT NULL CHECK (importance IN ('required','nice_to_have')),
  PRIMARY KEY (job_id, skill_id)
);

-- Resume versions (one row per distinct file content) and the skills found in it.
CREATE TABLE IF NOT EXISTS resume (
  id              bigserial PRIMARY KEY,
  file_name       text NOT NULL,
  file_hash       text NOT NULL UNIQUE,
  extracted_text  text,
  profile         jsonb,                                       -- years of experience, roles, education, summary
  updated_at      timestamptz NOT NULL DEFAULT now()
);
-- (012) extracted_skills duplicated resume_skills; the raw AI output stays in ai_results. CASCADE drops the views
-- built on current_resume (SELECT *); 005 / 008 / 010 re-create them later in the same setup run.
ALTER TABLE resume DROP COLUMN IF EXISTS extracted_skills CASCADE;
CREATE TABLE IF NOT EXISTS resume_skills (
  resume_id  bigint NOT NULL REFERENCES resume(id) ON DELETE CASCADE,
  skill_id   bigint NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  level      text CHECK (level IN ('strong','working','basic')),
  evidence   text,
  PRIMARY KEY (resume_id, skill_id)
);

-- Raw AI outputs are stored first, then applied by apply_ai_results() in one transaction.
-- If applying fails, the row stays unapplied and the jobs stay in the backlog.
CREATE TABLE IF NOT EXISTS ai_results (
  id          bigserial PRIMARY KEY,
  task        text NOT NULL,                                   -- 'job_skills' | 'resume_skills'
  payload     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  applied_at  timestamptz,
  apply_error text
);

-- One apply function per task: apply_<task>(payload jsonb). New AI tasks just add a function (e.g. in 005).
CREATE OR REPLACE FUNCTION apply_job_skills(p jsonb) RETURNS void AS $$
BEGIN
  PERFORM set_config('career.source', 'job_skills', true);
  INSERT INTO skills (name, category, ai_workflow_relevance)
    SELECT trim(s->>'name'), s->>'category', LEAST(3, GREATEST(0, (s->>'ai_workflow_relevance')::int))
    FROM jsonb_array_elements(p->'results') j, jsonb_array_elements(j->'skills') s
    WHERE coalesce(trim(s->>'name'), '') <> ''
    ON CONFLICT ((lower(name))) DO NOTHING;
  INSERT INTO job_skills (job_id, skill_id, importance)
    SELECT (j->>'id')::bigint, k.id, min(s->>'importance')        -- 'nice_to_have' < 'required' → keeps nice_to_have only if never required
    FROM jsonb_array_elements(p->'results') j, jsonb_array_elements(j->'skills') s
    JOIN skills k ON lower(k.name) = lower(trim(s->>'name'))
    WHERE EXISTS (SELECT 1 FROM jobs WHERE id = (j->>'id')::bigint)
    GROUP BY 1, 2
    ON CONFLICT DO NOTHING;
  UPDATE job_skills js SET importance = 'required'
    FROM jsonb_array_elements(p->'results') j, jsonb_array_elements(j->'skills') s, skills k
    WHERE lower(k.name) = lower(trim(s->>'name')) AND js.job_id = (j->>'id')::bigint AND js.skill_id = k.id
      AND s->>'importance' = 'required' AND js.importance <> 'required';
  UPDATE jobs SET processed_at = now()
    WHERE id IN (SELECT (j->>'id')::bigint FROM jsonb_array_elements(p->'results') j);
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION apply_resume_skills(p jsonb) RETURNS void AS $$
DECLARE rid bigint;
BEGIN
  PERFORM set_config('career.source', 'resume', true);
  INSERT INTO resume (file_name, file_hash, extracted_text, profile)   -- the raw AI output stays in ai_results
    VALUES (p->>'file_name', p->>'file_hash', p->>'text', p->'profile')
    ON CONFLICT (file_hash) DO UPDATE SET profile = EXCLUDED.profile, updated_at = now()
    RETURNING id INTO rid;
  INSERT INTO skills (name, category, ai_workflow_relevance, status)
    SELECT trim(s->>'name'), s->>'category', LEAST(3, GREATEST(0, (s->>'ai_workflow_relevance')::int)), 'already_known'
    FROM jsonb_array_elements(p->'skills') s
    WHERE coalesce(trim(s->>'name'), '') <> ''
    ON CONFLICT ((lower(name))) DO NOTHING;
  -- a skill first seen in jobs and now found in the resume: up_to_learn → already_known (user-set statuses are kept)
  UPDATE skills k SET status = 'already_known'
    FROM jsonb_array_elements(p->'skills') s
    WHERE lower(k.name) = lower(trim(s->>'name')) AND k.status = 'up_to_learn';
  DELETE FROM resume_skills WHERE resume_id = rid;
  INSERT INTO resume_skills (resume_id, skill_id, level, evidence)
    SELECT DISTINCT ON (k.id) rid, k.id, s->>'level', left(s->>'evidence', 300)
    FROM jsonb_array_elements(p->'skills') s JOIN skills k ON lower(k.name) = lower(trim(s->>'name'));
END $$ LANGUAGE plpgsql;

-- Dispatcher: applies every unapplied ai_results row with apply_<task>(payload).
CREATE OR REPLACE FUNCTION apply_ai_results() RETURNS integer AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM ai_results WHERE applied_at IS NULL ORDER BY id FOR UPDATE LOOP
   BEGIN  -- one bad AI output must not block the others: its changes roll back, error is recorded, work stays pending
    IF r.task !~ '^[a-z_]+$' THEN RAISE EXCEPTION 'bad ai_results task name %', r.task; END IF;
    EXECUTE format('SELECT apply_%s($1)', r.task) USING r.payload;   -- unknown task → "function does not exist" → apply_error
    UPDATE ai_results SET applied_at = now() WHERE id = r.id;
    n := n + 1;
   EXCEPTION WHEN OTHERS THEN
    UPDATE ai_results SET applied_at = now(), apply_error = SQLERRM WHERE id = r.id;
   END;
  END LOOP;
  RETURN n;
END $$ LANGUAGE plpgsql;

-- Skill extraction backlog: screened developer jobs (not non_dev) whose skills were not extracted yet.
CREATE OR REPLACE VIEW ai_backlog AS
  SELECT 'job_screening' AS task, count(*) AS pending
    FROM jobs j LEFT JOIN job_screening s ON s.job_id = j.id WHERE s.job_id IS NULL
  UNION ALL
  SELECT 'job_skills', count(*)
    FROM jobs j JOIN job_screening s ON s.job_id = j.id WHERE j.processed_at IS NULL AND s.role_type <> 'non_dev';

-- Skill demand: how many jobs / distinct companies ask for each skill (all developer jobs, and only the relevant ones),
-- plus resume level. Rank by companies, not jobs: one company with many posts (e.g. Canonical) would skew job counts.
DROP VIEW IF EXISTS skill_demand CASCADE;   -- 005 views depend on it: re-run 005 after 004
CREATE VIEW skill_demand AS
  SELECT k.id, k.name, k.category, k.ai_workflow_relevance, k.status,
         count(DISTINCT lower(j.company))                                             AS companies_all,
         count(DISTINCT lower(j.company)) FILTER (WHERE s.relevant)                   AS companies_relevant,
         count(DISTINCT js.job_id)                                                    AS jobs_all,
         count(DISTINCT js.job_id) FILTER (WHERE s.relevant)                          AS jobs_relevant,
         count(DISTINCT js.job_id) FILTER (WHERE js.importance = 'required')          AS jobs_required,
         (SELECT rs.level FROM resume_skills rs JOIN resume r ON r.id = rs.resume_id
           WHERE rs.skill_id = k.id ORDER BY r.updated_at DESC LIMIT 1)               AS resume_level
  FROM skills k
  LEFT JOIN job_skills js ON js.skill_id = k.id
  LEFT JOIN jobs j ON j.id = js.job_id
  LEFT JOIN job_screening s ON s.job_id = js.job_id
  GROUP BY k.id;
