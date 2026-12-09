-- 015: personal notes per skill (user request 2026-12-08: give the skills knowledge base a Notion / Airtable feel).
-- Each skill gets a free-text "page body" (what I learned, links, next steps), edited on the website – Skills board
-- side peek and the skill page. The status-history trigger only fires on status changes, so notes don't add events.
-- Idempotent; run after 014.
ALTER TABLE skills ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE skills ADD COLUMN IF NOT EXISTS notes_updated_at timestamptz;
