-- 009: Discord reminders for unfinished weekly-plan items (user request 2026-12-07).
-- Mon & Wed 10:00 Israel time (workflow "Discord reminders"; logic in prompts/discord-remind.js).
-- Missed because the PC was off/asleep → sent once when n8n is back, the same day only (until 22:00).
-- Every attempt is logged in automation_runs as task 'discord_reminder' (success with details.sent true/false, or failed).
-- Idempotent; run after 008.

-- The reminder_input view (this week's plan items and ticks) is in 012_plan_items.sql.

-- Today's reminder slot (Mon/Wed 10:00) if it has passed, it is still before 22:00, and no successful attempt since
-- (a successful attempt may also be "not sent" by the Monday rule).
CREATE OR REPLACE VIEW reminder_missed AS
WITH il AS (SELECT now() AT TIME ZONE 'Asia/Jerusalem' AS t),
slot AS (
  SELECT (date_trunc('day', il.t) + time '10:00') AT TIME ZONE 'Asia/Jerusalem' AS slot
  FROM il
  WHERE extract(isodow FROM il.t) IN (1, 3) AND il.t::time >= time '10:03' AND il.t::time < time '22:00'
)
SELECT s.slot,
       NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.task = 'discord_reminder' AND r.status = 'success' AND r.started_at >= s.slot)
       AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.task = 'discord_reminder' AND r.status = 'failed'
                       AND r.started_at >= greatest(s.slot, now() - interval '1 hour')) AS missed       -- a failed send is retried hourly
FROM slot s;
