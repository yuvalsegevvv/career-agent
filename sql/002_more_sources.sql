-- More ATS boards of Israeli companies / Israeli R&D centers (probed 2026-12-02: boards with Israel jobs).
-- Idempotent. Run: docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d career' < sql/002_more_sources.sql
INSERT INTO job_sources (kind, name, url) VALUES
  ('greenhouse','SentinelOne','https://boards-api.greenhouse.io/v1/boards/sentinellabs/jobs?content=true'),
  ('ashby','Moon Active','https://api.ashbyhq.com/posting-api/job-board/moonactive'),
  ('greenhouse','Gong','https://boards-api.greenhouse.io/v1/boards/gongio/jobs?content=true'),
  ('greenhouse','NICE','https://boards-api.greenhouse.io/v1/boards/nice/jobs?content=true'),
  ('greenhouse','Navan','https://boards-api.greenhouse.io/v1/boards/tripactions/jobs?content=true'),
  ('lever','WalkMe','https://api.lever.co/v0/postings/walkme?mode=json'),
  ('greenhouse','Apiiro','https://boards-api.greenhouse.io/v1/boards/apiiro/jobs?content=true'),
  ('greenhouse','Placer.ai','https://boards-api.greenhouse.io/v1/boards/placerlabs/jobs?content=true'),
  ('ashby','Finout','https://api.ashbyhq.com/posting-api/job-board/finout'),
  ('greenhouse','Mixtiles','https://boards-api.greenhouse.io/v1/boards/mixtiles/jobs?content=true'),
  ('greenhouse','Orca Security','https://boards-api.greenhouse.io/v1/boards/orcasecurity/jobs?content=true'),
  ('greenhouse','Salt Security','https://boards-api.greenhouse.io/v1/boards/saltsecurity/jobs?content=true'),
  ('greenhouse','Zscaler','https://boards-api.greenhouse.io/v1/boards/zscaler/jobs?content=true'),
  ('greenhouse','Datarails','https://boards-api.greenhouse.io/v1/boards/datarails/jobs?content=true'),
  ('lever','Cloudinary','https://api.lever.co/v0/postings/cloudinary?mode=json'),
  ('greenhouse','Island','https://boards-api.greenhouse.io/v1/boards/island/jobs?content=true'),
  ('ashby','HoneyBook','https://api.ashbyhq.com/posting-api/job-board/honeybook'),
  ('greenhouse','Optimove','https://boards-api.greenhouse.io/v1/boards/optimove/jobs?content=true'),
  ('greenhouse','Datadog','https://boards-api.greenhouse.io/v1/boards/datadog/jobs?content=true'),
  ('greenhouse','BigID','https://boards-api.greenhouse.io/v1/boards/bigid/jobs?content=true'),
  ('ashby','Harmony','https://api.ashbyhq.com/posting-api/job-board/harmony'),
  ('ashby','Sisense','https://api.ashbyhq.com/posting-api/job-board/sisense'),
  ('ashby','Snowflake','https://api.ashbyhq.com/posting-api/job-board/snowflake'),
  ('greenhouse','Duda','https://boards-api.greenhouse.io/v1/boards/duda/jobs?content=true')
ON CONFLICT (url) DO NOTHING;
