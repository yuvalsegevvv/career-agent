-- Run log for every automation + AI screening results. Idempotent.
-- Run: docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d career' < sql/003_ai_backlog.sql

-- One row per attempt of an automation (job_intake, job_screening, later: skill_extraction, ...).
-- Used for catch-up (was the weekly run done?) and to see AI failures (usage limit etc.).
CREATE TABLE IF NOT EXISTS automation_runs (
  id          bigserial PRIMARY KEY,
  task        text NOT NULL,
  status      text NOT NULL CHECK (status IN ('started','success','failed')),
  started_at  timestamptz NOT NULL DEFAULT now(),
  items       integer,
  error       text,
  details     jsonb
);
CREATE INDEX IF NOT EXISTS automation_runs_task_idx ON automation_runs (task, status, started_at DESC);

-- AI screening result per job. A job WITHOUT a row here is in the backlog (pending).
-- Failed AI calls write nothing here, so those jobs are retried automatically.
CREATE TABLE IF NOT EXISTS job_screening (
  job_id              bigint PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  relevant            boolean NOT NULL,
  role_type           text,
  seniority           text,
  min_years_required  numeric,
  location_ok         boolean,
  reason              text,
  model               text,
  effort              text,
  screened_at         timestamptz NOT NULL DEFAULT now()
);

-- Handy view: what the website / weekly plan will read.
CREATE OR REPLACE VIEW relevant_jobs AS
  SELECT j.*, s.role_type, s.seniority, s.min_years_required, s.reason, s.screened_at
  FROM jobs j JOIN job_screening s ON s.job_id = j.id
  WHERE s.relevant;

CREATE OR REPLACE VIEW ai_backlog AS
  SELECT 'job_screening' AS task, count(*) AS pending
  FROM jobs j LEFT JOIN job_screening s ON s.job_id = j.id WHERE s.job_id IS NULL;
