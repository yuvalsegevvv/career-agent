-- Job intake tables (career DB). Idempotent: safe to run again.
-- Run: docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d career' < sql/001_jobs.sql

-- Where we collect from. One row = one fetch URL (an ATS board of a company, or a page of a remote board).
CREATE TABLE IF NOT EXISTS job_sources (
  id          serial PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('greenhouse','lever','ashby','smartrecruiters',
                                            'himalayas','jobicy','remotive','remoteok')),
  name        text NOT NULL,              -- company or board name, shown in reports
  url         text NOT NULL UNIQUE,       -- the public, keyless, read-only JSON endpoint
  active      boolean NOT NULL DEFAULT true,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Collected job posts (already filtered: last 168h, Israel or remote-open-to-Israel, not senior/student).
CREATE TABLE IF NOT EXISTS jobs (
  id              bigserial PRIMARY KEY,
  source          text NOT NULL,          -- greenhouse / lever / ... / hn
  source_name     text,                   -- job_sources.name (company / board)
  external_id     text NOT NULL,          -- the source's own job id
  source_url      text,                   -- link back to the original post (required by remote boards)
  apply_url       text,
  company         text,
  title           text NOT NULL,
  location        text,
  is_remote       boolean,
  seniority_hint  text,                   -- junior | unspecified (from source fields / title, no AI)
  description     text,                   -- plain text
  posted_at       timestamptz,
  fetched_at      timestamptz NOT NULL DEFAULT now(),
  processed_at    timestamptz,            -- set later by skill extraction
  raw             jsonb,                  -- small subset of the original record
  UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS jobs_posted_at_idx ON jobs (posted_at DESC);
CREATE INDEX IF NOT EXISTS jobs_unprocessed_idx ON jobs (fetched_at) WHERE processed_at IS NULL;

-- Seed sources. ATS boards of Israeli tech companies that had Israel jobs on 2026-12-02.
INSERT INTO job_sources (kind, name, url) VALUES
  ('greenhouse','Payoneer','https://boards-api.greenhouse.io/v1/boards/payoneer/jobs?content=true'),
  ('greenhouse','Riskified','https://boards-api.greenhouse.io/v1/boards/riskified/jobs?content=true'),
  ('greenhouse','Similarweb','https://boards-api.greenhouse.io/v1/boards/similarweb/jobs?content=true'),
  ('greenhouse','Taboola','https://boards-api.greenhouse.io/v1/boards/taboola/jobs?content=true'),
  ('greenhouse','Wiz','https://boards-api.greenhouse.io/v1/boards/wizinc/jobs?content=true'),
  ('greenhouse','Axonius','https://boards-api.greenhouse.io/v1/boards/axonius/jobs?content=true'),
  ('greenhouse','Cato Networks','https://boards-api.greenhouse.io/v1/boards/catonetworks/jobs?content=true'),
  ('greenhouse','AppsFlyer','https://boards-api.greenhouse.io/v1/boards/appsflyer/jobs?content=true'),
  ('greenhouse','JFrog','https://boards-api.greenhouse.io/v1/boards/jfrog/jobs?content=true'),
  ('greenhouse','Yotpo','https://boards-api.greenhouse.io/v1/boards/yotpo/jobs?content=true'),
  ('greenhouse','Forter','https://boards-api.greenhouse.io/v1/boards/forter/jobs?content=true'),
  ('greenhouse','Via','https://boards-api.greenhouse.io/v1/boards/via/jobs?content=true'),
  ('greenhouse','Transmit Security','https://boards-api.greenhouse.io/v1/boards/transmitsecurity/jobs?content=true'),
  ('ashby','Redis','https://api.ashbyhq.com/posting-api/job-board/redis'),
  ('smartrecruiters','Armis','https://api.smartrecruiters.com/v1/companies/armis/postings?limit=100'),
  -- remote boards (attribution: keep source_url = link back to the board)
  ('himalayas','Himalayas p1','https://himalayas.app/jobs/api/search?country=Israel&sort=recent&page=1'),
  ('himalayas','Himalayas p2','https://himalayas.app/jobs/api/search?country=Israel&sort=recent&page=2'),
  ('himalayas','Himalayas p3','https://himalayas.app/jobs/api/search?country=Israel&sort=recent&page=3'),
  ('himalayas','Himalayas p4','https://himalayas.app/jobs/api/search?country=Israel&sort=recent&page=4'),
  ('himalayas','Himalayas p5','https://himalayas.app/jobs/api/search?country=Israel&sort=recent&page=5'),
  ('jobicy','Jobicy','https://jobicy.com/api/v2/remote-jobs?count=100&industry=engineering'),
  ('remotive','Remotive','https://remotive.com/api/remote-jobs?category=software-dev'),
  ('remoteok','RemoteOK','https://remoteok.com/api?tag=dev')
ON CONFLICT (url) DO NOTHING;
