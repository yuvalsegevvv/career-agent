-- 013: jobs from the job-alert EMAILS of LinkedIn / Indeed / Drushim / AllJobs (user request 2026-12-07).
-- Their terms forbid automated collection, so the sites are never scraped or fetched. The user subscribes a
-- DEDICATED mailbox (not their real email) to the sites' own job alerts; n8n reads that mailbox over IMAP.
--   1. workflow "Job alert emails" (IMAP trigger) stores each alert email here – no AI, nothing parsed yet;
--   2. workflow "AI: jobs from alert emails" (pipeline step, before screening): prompts/alert-jobs.js takes the job
--      links out of each email itself, Claude (Haiku) only names title / company / location for those links, and
--      apply_alert_jobs() adds them to `jobs`. A link Claude invents is impossible: only extracted links are kept.
-- An email is pending until parsed_at is set (backlog pattern: a failed AI call leaves it pending).
-- Alert jobs have no full description (the posting itself is never fetched). Pasting the posting text on the
-- website ("Add a job" with the same link) fills it in and re-runs screening + skills for that job.
-- Idempotent; run after 012.

CREATE TABLE IF NOT EXISTS alert_emails (
  id           bigserial PRIMARY KEY,
  message_id   text NOT NULL UNIQUE,                 -- Message-ID header (dedupe; the IMAP trigger may re-deliver)
  site         text NOT NULL CHECK (site IN ('linkedin', 'indeed', 'drushim', 'alljobs')),
  sender       text,
  subject      text,
  received_at  timestamptz NOT NULL DEFAULT now(),
  body_html    text,
  body_text    text,
  stored_at    timestamptz NOT NULL DEFAULT now(),
  parsed_at    timestamptz,                          -- jobs taken out (NULL = waiting for the AI step)
  jobs_found   int
);
CREATE INDEX IF NOT EXISTS alert_emails_pending_idx ON alert_emails (received_at) WHERE parsed_at IS NULL;

-- Which alert emails mentioned a job (a job often shows up in several alerts).
CREATE TABLE IF NOT EXISTS job_alert_emails (
  job_id          bigint NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  alert_email_id  bigint NOT NULL REFERENCES alert_emails(id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, alert_email_id)
);

-- Domains each site sends from / links to (tracking hosts included, e.g. click.linkedin.com, cts.indeed.com).
CREATE OR REPLACE FUNCTION alert_site_domain(site text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE site WHEN 'linkedin' THEN 'linkedin.com' WHEN 'indeed' THEN 'indeed.com'
                   WHEN 'drushim' THEN 'drushim.co.il' WHEN 'alljobs' THEN 'alljobs.co.il' END
$$;

-- AI apply: payload = {emails:[{id, jobs:[{site, external_id, url, title, company, location, snippet}]}]}
-- A malformed job is skipped (not the whole batch); every listed email is marked parsed.
CREATE OR REPLACE FUNCTION apply_alert_jobs(p jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE e jsonb; j jsonb; eid bigint; jid bigint; n int; site text;
BEGIN
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p->'emails', '[]')) LOOP
    eid := (e->>'id')::bigint;
    SELECT a.site INTO site FROM alert_emails a WHERE a.id = eid;
    IF site IS NULL THEN CONTINUE; END IF;
    n := 0;
    FOR j IN SELECT * FROM jsonb_array_elements(coalesce(e->'jobs', '[]')) LOOP
      CONTINUE WHEN j->>'site' IS DISTINCT FROM site
                 OR coalesce(trim(j->>'title'), '') = ''
                 OR coalesce(j->>'external_id', '') !~ '^[A-Za-z0-9:_-]{1,80}$'
                 OR coalesce(j->>'url', '') !~* ('^https://([a-z0-9-]+\.)*' || replace(alert_site_domain(site), '.', '\.') || '(/|$|\?)');
      INSERT INTO jobs (source, source_name, external_id, source_url, company, title, location, seniority_hint, description, raw)
        VALUES (site, CASE site WHEN 'linkedin' THEN 'LinkedIn' WHEN 'indeed' THEN 'Indeed' WHEN 'drushim' THEN 'Drushim'
                                ELSE 'AllJobs' END || ' job alert', j->>'external_id', j->>'url', nullif(trim(j->>'company'), ''),
                left(trim(j->>'title'), 300), nullif(trim(j->>'location'), ''), 'unspecified', nullif(trim(j->>'snippet'), ''),
                jsonb_build_object('via', 'email_alert', 'alert_email_id', eid))
        ON CONFLICT (source, external_id) DO NOTHING;
      SELECT id INTO jid FROM jobs WHERE source = site AND external_id = j->>'external_id';
      INSERT INTO job_alert_emails (job_id, alert_email_id) VALUES (jid, eid) ON CONFLICT DO NOTHING;
      n := n + 1;
    END LOOP;
    UPDATE alert_emails SET parsed_at = now(), jobs_found = n WHERE id = eid;
  END LOOP;
END $$;

-- 005's backlog view + the alert step (same columns, one more row).
CREATE OR REPLACE VIEW ai_backlog AS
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
  SELECT 'weekly_plan', count(*) FROM weekly_plan_slot WHERE NOT done
  UNION ALL
  SELECT 'alert_jobs', count(*) FROM alert_emails WHERE parsed_at IS NULL;

-- Pasted posting text for a job that came from an alert (no description yet): store it and send the job through
-- screening + skill extraction again. Returns false when the job is unknown or already has a description.
CREATE OR REPLACE FUNCTION add_alert_job_description(p_job bigint, p_text text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE jobs SET description = p_text, processed_at = NULL
    WHERE id = p_job AND raw->>'via' = 'email_alert' AND coalesce(length(description), 0) < length(p_text);
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM job_skills WHERE job_id = p_job;
  DELETE FROM job_screening WHERE job_id = p_job;
  RETURN true;
END $$;
