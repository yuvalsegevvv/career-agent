# Career Agent – first-time setup on Windows (PowerShell). Safe to run again later.
#   1. builds + starts the containers (Postgres, n8n with Claude Code CLI, website)
#   2. creates / updates the database tables (sql/*.sql, in order)
#   3. imports the n8n credential + all workflows (workflows/*.json) and turns the scheduled ones on
# Usage (in this folder):  powershell -ExecutionPolicy Bypass -File .\setup.ps1
$ErrorActionPreference = 'Continue'   # docker writes progress to stderr; failures are checked via $LASTEXITCODE
Set-Location $PSScriptRoot

function Fail($msg) { Write-Host "ERROR: $msg" -ForegroundColor Red; exit 1 }
function Step($msg) { Write-Host "`n== $msg" -ForegroundColor Cyan }

if (-not (Test-Path .env)) { Fail ".env not found. Copy .env.example to .env and fill it in first (see README.md)." }
if (Select-String -Path .env -Pattern '^POSTGRES_PASSWORD=(change-me.*)?\s*$' -Quiet) { Fail "Set POSTGRES_PASSWORD in .env first." }
docker info *> $null; if ($LASTEXITCODE -ne 0) { Fail "Docker is not running. Start Docker Desktop and try again." }

Step "Building and starting containers (first time: several minutes)"
docker compose up -d --build; if ($LASTEXITCODE -ne 0) { Fail "docker compose up failed." }

Step "Waiting for n8n"
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  docker compose exec -T n8n wget -qO- http://127.0.0.1:5678/healthz *> $null
  if ($LASTEXITCODE -eq 0) { $ok = $true; break }
  Start-Sleep -Seconds 3
}
if (-not $ok) { Fail "n8n did not start. Check: docker compose logs n8n" }

Step "Database tables (sql/*.sql)"
docker compose exec -T postgres sh /setup/apply-sql.sh
if ($LASTEXITCODE -ne 0) { Fail "A SQL script failed (see above)." }

Step "n8n credential + workflows"
# n8n is stopped during the import, so no schedule can start a run that the restart would cut off
docker compose stop n8n | Out-Null
# job-alert mailbox login: handed to the one-off import container by NAME only (value never on a command line)
foreach ($l in Get-Content .env) {
  if ($l -match '^\s*(ALERT_IMAP_(USER|PASSWORD|HOST|PORT))\s*=\s*(.*?)\s*$') {
    Set-Item -Path "env:$($Matches[1])" -Value ($Matches[3] -replace '^["'']|["'']$', '')
  }
}
docker compose run --rm --no-deps -T -e ALERT_IMAP_USER -e ALERT_IMAP_PASSWORD -e ALERT_IMAP_HOST -e ALERT_IMAP_PORT --entrypoint sh n8n /setup/n8n-import.sh
$importExit = $LASTEXITCODE
Step "Starting n8n (schedules on)"
docker compose start n8n | Out-Null
if ($importExit -ne 0) { Fail "Importing into n8n failed (see above)." }

$n8nPort = 5678; $webPort = 3000
foreach ($l in Get-Content .env) {
  if ($l -match '^\s*N8N_PORT\s*=\s*(\d+)') { $n8nPort = $Matches[1] }
  if ($l -match '^\s*WEB_PORT\s*=\s*(\d+)') { $webPort = $Matches[1] }
}
Write-Host "`nDone. Next steps (README.md, 'After setup'):" -ForegroundColor Green
Write-Host "  1. Open http://localhost:$n8nPort and create your n8n owner account"
Write-Host "  2. Log in to Claude inside n8n:  docker compose exec -it n8n claude   then /login, then /exit"
Write-Host "  3. Upload your resume (PDF) at http://localhost:$webPort/resume"
