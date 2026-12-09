-- Runs automatically only the FIRST time the Postgres container starts (empty data volume).
-- Creates a separate database for the project data, so it stays apart from n8n's internal tables.
CREATE DATABASE career;
