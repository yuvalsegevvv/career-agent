-- 011: weekly "coding quest" written by hand, WITHOUT AI tools (user request 2026-12-07).
-- Every weekly plan now has two quests:
--   quest        – the big, varied project done WITH AI tools (most of the week's time, unchanged)
--   coding_quest – a short (~50–100 lines) LeetCode-style algorithm in a language that job posts ask for and the
--                  resume is weak in ("old-school" jobs that still test manual coding). It becomes a module of the
--                  big quest: the AI may call it and test it, but never edit it – bugs in it are fixed by hand.
-- Its acceptance criteria are tickable; all ticked → learning_log kind 'coding'. Stored in plan_quests / plan_items (012).
-- Idempotent; run after 010.

ALTER TABLE learning_log DROP CONSTRAINT IF EXISTS learning_log_kind_check;
ALTER TABLE learning_log ADD CONSTRAINT learning_log_kind_check CHECK (kind IN ('reading', 'video', 'quest', 'coding', 'practice'));

-- Languages that job posts ask for, with the resume level: input for choosing the coding quest's language.
CREATE OR REPLACE VIEW language_demand AS
SELECT name, companies_all, companies_relevant, coalesce(resume_level, 'none') AS resume_level, status
FROM skill_demand
WHERE category = 'language' AND companies_all > 0
ORDER BY companies_relevant DESC, companies_all DESC, name;
