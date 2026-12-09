#!/bin/sh
# Database backup (review fix 2026-12-08). Runs in the `backup` compose service (postgres:16-alpine image).
#   loop (default): every hour, if the newest backup is older than BACKUP_EVERY_HOURS (24) → back up now.
#                   So a PC that was off still gets its backup as soon as it is back – never two for missed days.
#   now:            back up immediately (docker compose exec backup sh /backup/backup.sh now)
# One backup = /backups/<YYYY-MM-DD_HHMM>/career.dump + n8n.dump (pg_dump custom format, compressed).
# Keeps the newest BACKUP_KEEP (14) backups. Every run is logged in career.automation_runs (task 'backup'),
# so the website Status page shows it and a failing backup triggers the Discord failure alert.
# Restore: see README.md → "Backups".
set -u
DIR=/backups
EVERY_H="${BACKUP_EVERY_HOURS:-24}"
KEEP="${BACKUP_KEEP:-14}"
export PGHOST=postgres PGPORT=5432          # PGUSER / PGPASSWORD come from the environment (.env)

log_run() {   # $1 status, $2 items, $3 error, $4 details json
  psql -q -d career -v ON_ERROR_STOP=1 -c \
    "INSERT INTO automation_runs (task, status, items, error, details) VALUES ('backup', '$1', $2, NULLIF(\$e\$$3\$e\$, ''), '$4'::jsonb)" \
    >/dev/null 2>&1 || echo "backup: could not write the log row"
}

backup_now() {
  stamp=$(date +%Y-%m-%d_%H%M)
  tmp="$DIR/.partial-$stamp"
  rm -rf "$DIR"/.partial-*
  mkdir -p "$tmp" || { echo "backup: cannot write $DIR"; return 1; }
  err=""
  for db in career n8n; do
    if ! out=$(pg_dump -d "$db" -Fc -f "$tmp/$db.dump" 2>&1); then err="$err $db: $(echo "$out" | tail -n 1)"; fi
  done
  if [ -n "$err" ]; then
    rm -rf "$tmp"
    echo "backup FAILED:$err"
    log_run failed 0 "$(echo "$err" | tr "'" ' ' | cut -c1-500)" '{}'
    return 1
  fi
  mv "$tmp" "$DIR/$stamp"
  size=$(du -sk "$DIR/$stamp" | cut -f1)
  # keep the newest $KEEP backups
  ls -1d "$DIR"/20* 2>/dev/null | sort | head -n "-$KEEP" | while read -r old; do rm -rf "$old"; done
  count=$(ls -1d "$DIR"/20* 2>/dev/null | wc -l)
  echo "backup OK: $stamp (${size} KB, $count kept)"
  log_run success 2 '' "{\"folder\": \"$stamp\", \"kb\": $size, \"kept\": $count}"
}

newest_age_h() {   # hours since the newest backup folder was written; 999999 if none
  newest=$(ls -1d "$DIR"/20* 2>/dev/null | sort | tail -n 1)
  [ -z "$newest" ] && { echo 999999; return; }
  echo $(( ( $(date +%s) - $(stat -c %Y "$newest") ) / 3600 ))
}

if [ "${1:-loop}" = "now" ]; then backup_now; exit $?; fi

echo "backup service: checks every hour, backs up when the newest backup is ≥ ${EVERY_H} h old, keeps ${KEEP}"
sleep 60   # let Postgres settle after a (re)start
while true; do
  if [ "$(newest_age_h)" -ge "$EVERY_H" ]; then
    backup_now || true
  fi
  sleep 3600
done
