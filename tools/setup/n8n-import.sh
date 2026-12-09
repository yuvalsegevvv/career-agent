#!/bin/sh
# Runs in a one-off n8n container while the main n8n is stopped (called by setup.ps1 / setup.sh):
#   1. creates the n8n credential "Postgres – career DB" from the container's DB env vars (password never printed),
#      and "Job-alert mailbox (IMAP)" if ALERT_IMAP_USER + ALERT_IMAP_PASSWORD are set (passed by setup from .env),
#   2. imports every workflow in /workflows (= ./workflows), keeping their ids so workflows that call each other
#      and the credential reference still match,
#   3. publishes (= activates) the ones exported as active – called workflows first, so their callers can publish –
#      plus the IMAP alert workflow when its mailbox credential exists.
# Safe to re-run: same ids → the repo version replaces what is in n8n.
set -e
export N8N_RUNNERS_BROKER_PORT=5690   # in case it is run next to a running n8n
TMP=$(mktemp -d)
mkdir -p /files/.ai          # temp prompt/input files of the AI + reminder workflows (not in git)
trap 'rm -rf "$TMP"' EXIT

node -e '
const e = process.env;
const cred = [{
  id: "rcgjFnuTerT36c55", name: "Postgres – career DB", type: "postgres",
  data: { host: "postgres", port: 5432, database: "career", user: e.DB_POSTGRESDB_USER,
          password: e.DB_POSTGRESDB_PASSWORD, ssl: "disable", allowUnauthorizedCerts: false, maxConnections: 10, sshTunnel: false },
}];
if (e.ALERT_IMAP_USER && e.ALERT_IMAP_PASSWORD) cred.push({
  id: "ImapJobAlerts001", name: "Job-alert mailbox (IMAP)", type: "imap",
  data: { user: e.ALERT_IMAP_USER, password: e.ALERT_IMAP_PASSWORD, host: e.ALERT_IMAP_HOST || "imap.gmail.com",
          port: Number(e.ALERT_IMAP_PORT || 993), secure: true, allowUnauthorizedCerts: false },
});
require("fs").writeFileSync(process.argv[1], JSON.stringify(cred));
' "$TMP/cred.json"
echo "→ credentials: Postgres – career DB$([ -n "$ALERT_IMAP_USER" ] && [ -n "$ALERT_IMAP_PASSWORD" ] && echo ", Job-alert mailbox (IMAP)")"
n8n import:credentials --input="$TMP/cred.json" > "$TMP/log" 2>&1 || { grep -iv password "$TMP/log"; exit 1; }
grep -i "imported" "$TMP/log" || true

mkdir "$TMP/wf"
cp /workflows/*.json "$TMP/wf/"
echo "→ workflows: importing $(ls "$TMP/wf" | wc -l) files"
n8n import:workflow --separate --input="$TMP/wf" > "$TMP/log" 2>&1 || { cat "$TMP/log"; exit 1; }
grep -i "imported" "$TMP/log" || true

# active workflows, called ones before their callers (Execute Workflow nodes)
node -e '
const fs = require("fs"), dir = process.argv[1];
const imap = !!(process.env.ALERT_IMAP_USER && process.env.ALERT_IMAP_PASSWORD);   // mailbox configured → alert intake on
const usesImap = w => w.nodes.some(n => n.credentials && n.credentials.imap);
const wfs = fs.readdirSync(dir).map(f => JSON.parse(fs.readFileSync(dir + "/" + f, "utf8"))).filter(w => w.active || (imap && usesImap(w)));
const calls = w => w.nodes.filter(n => n.type === "n8n-nodes-base.executeWorkflow").map(n => n.parameters.workflowId?.value ?? n.parameters.workflowId);
const done = new Set(), out = [];
const visit = w => { if (done.has(w.id)) return; done.add(w.id);
  for (const id of calls(w)) { const c = wfs.find(x => x.id === id); if (c) visit(c); } out.push(w.id + " " + w.name); };
wfs.forEach(visit);
console.log(out.join("\n"));
' "$TMP/wf" > "$TMP/order"
echo "→ publishing $(wc -l < "$TMP/order") active workflows"
while read -r id name; do
  n8n publish:workflow --id="$id" > "$TMP/log" 2>&1 || { echo "  FAILED: $name"; cat "$TMP/log"; exit 1; }
  echo "  ✓ $name"
done < "$TMP/order"
