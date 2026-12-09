// Discord notices (runs inside the n8n container, workflow "Discord notices"; sql/014):
//   node discord-notify.js <notices.json>
// notices.json = rows of the notices_pending view: [{ kind: 'weekly_plan' | 'failure', ref, payload }].
// Posts ONE Discord message per notice to DISCORD_WEBHOOK_URL (never printed). Prints one JSON line:
// { configured, sent_refs, skipped_refs, failed: [{ref, error}] }
//   sent_refs    → mark as sent
//   skipped_refs → Discord not configured: mark as handled (sent=false) so setting it up later doesn't flood
//   failed       → not marked; the catch-up check retries in 10 minutes
const fs = require('fs');

const SITE = 'http://localhost:3000';
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const plain = (s) => String(s ?? '').replace(/[`*_~|[\]]/g, '').replace(/\s+/g, ' ').trim();
const isUrl = (u) => /^https?:\/\/\S+$/.test(String(u || ''));
const link = (text, url) => (isUrl(url) ? `[${cut(plain(text), 90)}](${url})` : cut(plain(text), 90));

// Same names as the website Status page (web/server/src/status.ts).
const LABEL = {
  pipeline: 'Career pipeline', job_intake: 'Job intake (scan)', alert_email: 'Job alert emails', resume_skills: 'Resume skills',
  alert_jobs: 'Jobs from alert emails', job_screening: 'Job screening', job_skills: 'Job skill extraction',
  skill_ease: 'Skill ease rating', weekly_plan: 'Weekly plan', hot_job_alert: 'Hot job alert', backup: 'Database backup',
  discord_reminder: 'Discord reminder',
};

/** A short hint for the usual causes, from the error text. */
function hint(task, error) {
  const e = String(error || '').toLowerCase();
  if (/not logged in|login|unauthor|401|oauth|credential/.test(e) && !/imap/.test(e))
    return 'Claude may be logged out: `docker compose exec -it n8n claude` → `/login`.';
  if (/limit|usage|quota|rate/.test(e)) return 'Claude usage limit – nothing to do, the work waits and continues when the limit resets.';
  if (task === 'backup') return 'Check `docker compose logs backup` and the free disk space.';
  if (/timeout|timed out|econn|enotfound|network|fetch failed/.test(e)) return 'Network problem or a service is down – it retries by itself.';
  return 'Details on the Status page; the work waits and is retried on the next run.';
}

function weeklyPlanMessage(p) {
  const skills = (p.skills || []).map((s, i) => `**${i + 1}. ${plain(s.name)}** (${s.kind}) – ${cut(plain(s.goal || s.why), 180)}`);
  const fields = [];
  if (skills.length) fields.push({ name: '🎯 Top skills this week', value: cut(skills.join('\n'), 1024) });
  if (p.quest) {
    const q = p.quest;
    fields.push({ name: `🛠️ Quest: ${cut(plain(q.title), 230)}`,
      value: cut(`${plain(q.summary)}\n**Deliverable:** ${plain(q.deliverable)}` +
                 `\n${q.steps ? `${q.steps} steps` : ''}${q.hours ? ` · ~${Number(q.hours)} h` : ''}`, 1024) });
  }
  if (p.coding) {
    const c = p.coding;
    fields.push({ name: `✍️ Coding quest – no AI (${plain(c.language)})`,
      value: cut(`${plain(c.title)}${c.minutes ? ` · ~${c.minutes} min` : ''}`, 1024) });
  }
  const read = (p.readings || []).map((r) => `• ${link(r.text, r.url)}${r.minutes ? ` (${r.minutes} min)` : ''}`);
  if (read.length) fields.push({ name: '📖 Reading', value: cut(read.join('\n'), 1024) });
  const vids = (p.videos || []).map((v) => `• ${link(v.text, v.url)}${v.channel ? ` – ${cut(plain(v.channel), 40)}` : ''}${v.minutes ? ` (${v.minutes} min)` : ''}`);
  if (vids.length) fields.push({ name: '🎬 Watch', value: cut(vids.join('\n'), 1024) });
  return {
    username: 'Career Agent',
    content: p.updated ? '📅 **Your weekly plan was updated.**' : '📅 **Your new weekly plan is ready!**',
    embeds: [{
      title: cut(`Week of ${p.week_start}`, 256),
      url: SITE + '/',
      description: 'Tick the steps on the website as you go.',
      color: 0x3498db,
      fields,
    }],
    allowed_mentions: { parse: [] },      // plan text never pings anyone
  };
}

function failureMessage(f) {
  const label = LABEL[f.task] || f.task;
  return {
    username: 'Career Agent',
    content: `⚠️ **${plain(label)} failed ${f.fails} times in a row.**`,
    embeds: [{
      title: cut(`${label}: last failure ${new Date(f.last_at).toLocaleString('en-GB', { timeZone: 'Asia/Jerusalem' })}`, 256),
      url: SITE + '/status',
      description: cut(`**Last error:** ${plain(f.last_error) || '(no error text)'}\n\n${hint(f.task, f.last_error)}`, 2000),
      color: 0xe67e22,
    }],
    allowed_mentions: { parse: [] },
  };
}

/** Pure: the Discord payload for one notice (null for an unknown kind). */
function buildMessage(n) {
  if (!n || !n.payload) return null;
  if (n.kind === 'weekly_plan') return weeklyPlanMessage(n.payload);
  if (n.kind === 'failure') return failureMessage(n.payload);
  return null;
}

async function main() {
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  let notices;
  try { notices = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch (e) { return out({ error: 'bad input: ' + e.message }); }
  const r = { configured: true, sent_refs: [], skipped_refs: [], failed: [] };
  const url = process.env.DISCORD_WEBHOOK_URL || '';
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) {
    r.configured = false;
    r.skipped_refs = notices.map((n) => n.ref);
    return out(r);
  }
  for (const n of notices) {
    const msg = buildMessage(n);
    if (!msg) { r.skipped_refs.push(n.ref); continue; }
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg),
                                     signal: AbortSignal.timeout(15000) });
      if (res.ok) r.sent_refs.push(n.ref);
      else r.failed.push({ ref: n.ref, error: `Discord HTTP ${res.status} ${(await res.text()).slice(0, 200)}` });
    } catch (e) {
      r.failed.push({ ref: n.ref, error: 'Discord request failed: ' + (e.cause?.code || e.message) });
    }
  }
  out(r);
}

if (require.main === module) main();
module.exports = { buildMessage, hint };
