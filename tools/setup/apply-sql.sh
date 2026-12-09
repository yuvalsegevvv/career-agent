#!/bin/sh
# Runs INSIDE the postgres container (called by setup.ps1 / setup.sh): applies sql/*.sql to the "career" database,
# in file-name order. Every script is idempotent, so re-running is safe (004 drops a view that 005 re-creates).
set -e
for f in /sql/*.sql; do
  echo "  $f"
  PGOPTIONS="-c client_min_messages=warning" psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d career -f "$f" >/dev/null
done
