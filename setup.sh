#!/bin/sh
# Career Agent – first-time setup on macOS / Linux / Git Bash. Safe to run again later.
#   1. builds + starts the containers (Postgres, n8n with Claude Code CLI, website)
#   2. creates / updates the database tables (sql/*.sql, in order)
#   3. imports the n8n credential + all workflows (workflows/*.json) and turns the scheduled ones on
# Usage (in this folder):  sh setup.sh
set -e
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1   # Git Bash on Windows: keep container paths like /setup/... as they are

fail() { printf '\nERROR: %s\n' "$1" >&2; exit 1; }
step() { printf '\n== %s\n' "$1"; }

[ -f .env ] || fail ".env not found. Copy .env.example to .env and fill it in first (see README.md)."
grep -Eq '^POSTGRES_PASSWORD=(change-me.*)?[[:space:]]*$' .env && fail "Set POSTGRES_PASSWORD in .env first."
docker info >/dev/null 2>&1 || fail "Docker is not running. Start Docker and try again."

step "Building and starting containers (first time: several minutes)"
docker compose up -d --build

step "Waiting for n8n"
i=0
until docker compose exec -T n8n wget -qO- http://127.0.0.1:5678/healthz >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 60 ] || fail "n8n did not start. Check: docker compose logs n8n"; sleep 3
done

step "Database tables (sql/*.sql)"
docker compose exec -T postgres sh /setup/apply-sql.sh \
  || fail "A SQL script failed (see above)."

step "n8n credential + workflows"
# n8n is stopped during the import, so no schedule can start a run that the restart would cut off
docker compose stop n8n >/dev/null
import_ok=1
# job-alert mailbox login: handed to the one-off import container by NAME only (value never on a command line)
for v in ALERT_IMAP_USER ALERT_IMAP_PASSWORD ALERT_IMAP_HOST ALERT_IMAP_PORT; do
  val=$(sed -n "s/^[[:space:]]*$v[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 | sed 's/[[:space:]]*$//' | sed "s/^[\"']//; s/[\"']\$//")
  export "$v=$val"
done
docker compose run --rm --no-deps -T -e ALERT_IMAP_USER -e ALERT_IMAP_PASSWORD -e ALERT_IMAP_HOST -e ALERT_IMAP_PORT \
  --entrypoint sh n8n /setup/n8n-import.sh || import_ok=0
step "Starting n8n (schedules on)"
docker compose start n8n >/dev/null
[ "$import_ok" = 1 ] || fail "Importing into n8n failed (see above)."

N8N_PORT=$(sed -n 's/^N8N_PORT=\([0-9]*\).*/\1/p' .env); WEB_PORT=$(sed -n 's/^WEB_PORT=\([0-9]*\).*/\1/p' .env)
printf '\nDone. Next steps (README.md, "After setup"):\n'
printf '  1. Open http://localhost:%s and create your n8n owner account\n' "${N8N_PORT:-5678}"
printf '  2. Log in to Claude inside n8n:  docker compose exec -it n8n claude   then /login, then /exit\n'
printf '  3. Upload your resume (PDF) at http://localhost:%s/resume\n' "${WEB_PORT:-3000}"
