-- 010: "hot job" Discord alerts (user request 2026-12-07): a newly found job that is relevant AND matches the resume
-- unusually well → ping on Discord right away, so it is not missed. No AI: the match is computed from the skills the
-- AI already extracted (job_skills vs. resume_skills), so it runs after the job-skills step of the pipeline.
-- Idempotent; run after 009.

-- Weighted resume match per job: each skill the job lists counts 2 if required, 1 if nice-to-have, multiplied by how
-- well the resume has it (strong 1.0, working 0.8, basic 0.4, missing 0). score = sum / max possible (0..1).
CREATE OR REPLACE VIEW job_resume_match AS
SELECT js.job_id,
       count(*)                                                                    AS skills_total,
       count(rs.skill_id)                                                          AS skills_have,
       round(sum(w.weight * coalesce(lv.value, 0)) / sum(w.weight), 3)             AS score,
       array_agg(k.name ORDER BY w.weight DESC, k.name) FILTER (WHERE rs.skill_id IS NULL)     AS missing,
       array_agg(k.name ORDER BY w.weight DESC, k.name) FILTER (WHERE rs.skill_id IS NOT NULL) AS matched
FROM job_skills js
JOIN skills k ON k.id = js.skill_id
CROSS JOIN LATERAL (SELECT CASE js.importance WHEN 'required' THEN 2.0 ELSE 1.0 END AS weight) w
LEFT JOIN resume_skills rs ON rs.skill_id = js.skill_id AND rs.resume_id = (SELECT id FROM current_resume)
LEFT JOIN LATERAL (SELECT CASE rs.level WHEN 'strong' THEN 1.0 WHEN 'working' THEN 0.8 WHEN 'basic' THEN 0.4 END AS value) lv ON true
GROUP BY js.job_id;

-- One row per alert attempt that worked (or was skipped on purpose); a job is alerted at most once.
CREATE TABLE IF NOT EXISTS hot_job_alerts (
  job_id   bigint PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  score    numeric NOT NULL,
  sent     boolean NOT NULL,             -- false = Discord not configured at the time
  sent_at  timestamptz NOT NULL DEFAULT now()
);

-- Hot = relevant for me (screening) + score ≥ 0.5 + at least 4 listed skills (so 1-of-1 matches don't count)
-- + found in the last 14 days (old backlog never alerts) + not alerted yet.
-- For reference (2026-12-07): typical relevant jobs score ~0.2; 1 of 11 relevant jobs scored 0.68.
CREATE OR REPLACE VIEW hot_jobs_pending AS
SELECT j.id, j.company, j.title, j.location, j.source_url, s.min_years_required, s.reason,
       m.score, m.skills_have, m.skills_total, m.matched, m.missing
FROM jobs j
JOIN job_screening s    ON s.job_id = j.id AND s.relevant
JOIN job_resume_match m ON m.job_id = j.id
WHERE m.score >= 0.5
  AND m.skills_total >= 4
  AND j.fetched_at >= now() - interval '14 days'
  AND NOT EXISTS (SELECT 1 FROM hot_job_alerts a WHERE a.job_id = j.id)
ORDER BY m.score DESC;
