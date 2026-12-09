// Discord alert for "hot jobs" (runs inside the n8n container, workflow "Hot job alert"):
//   node discord-hot-jobs.js <jobs.json>
// jobs.json = rows of the hot_jobs_pending view (sql/010): relevant jobs that match the resume unusually well.
// Posts ONE message (pings @everyone) with up to 5 jobs to DISCORD_WEBHOOK_URL (never printed). Prints one JSON line:
// { sent, configured, job_ids, http_status?, error? }  – job_ids are the jobs that may be marked as alerted.
const fs = require('fs');

const SITE = 'http://localhost:3000';
const MAX = 5;
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const plain = (s) => String(s ?? '').replace(/[`*_~|[\]]/g, '').replace(/\s+/g, ' ').trim();
const list = (a, n) => { const x = (a || []).slice(0, n).map(plain); return x.join(', ') + ((a || []).length > n ? ', …' : ''); };

/** Pure: the Discord payload for these jobs (null if none). */
function buildAlert(jobs) {
  if (!Array.isArray(jobs) || !jobs.length) return null;
  const shown = jobs.slice(0, MAX);
  const embeds = shown.map((j) => {
    const pct = Math.round(Number(j.score) * 100);
    const url = /^https?:\/\//.test(j.source_url || '') ? j.source_url : `${SITE}/jobs/${j.id}`;
    const fields = [
      { name: 'Match', value: `${pct}% – you have ${j.skills_have} of ${j.skills_total} skills`, inline: true },
    ];
    if (j.min_years_required != null) fields.push({ name: 'Experience asked', value: `${j.min_years_required} yrs`, inline: true });
    if (j.location) fields.push({ name: 'Location', value: cut(plain(j.location), 100), inline: true });
    if ((j.matched || []).length) fields.push({ name: '✓ You have', value: cut(list(j.matched, 10), 1024) });
    if ((j.missing || []).length) fields.push({ name: '✗ Missing', value: cut(list(j.missing, 8), 1024) });
    return {
      title: cut(`🔥 ${plain(j.title)} – ${plain(j.company)}`, 256),
      url,
      description: cut(`${plain(j.reason)}\nDetails: ${SITE}/jobs/${j.id}`, 1000),
      color: 0xe74c3c,
      fields,
    };
  });
  const n = jobs.length;
  return {
    payload: {
      username: 'Career Agent',
      content: `@everyone 🔥 **${n === 1 ? 'Hot job found' : `${n} hot jobs found`}** – unusually good match for your resume. Apply soon so you don't miss ${n === 1 ? 'it' : 'them'}!` +
        (n > MAX ? `\n(showing ${MAX}; all are on ${SITE}/jobs)` : ''),
      embeds,
      allowed_mentions: { parse: ['everyone'] },   // only the fixed @everyone; job text is in embeds, which never ping
    },
    jobIds: jobs.map((j) => j.id),                 // all of them count as alerted (the message points to the rest)
  };
}

async function main() {
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  let jobs;
  try { jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch (e) { return out({ sent: false, error: 'bad input: ' + e.message }); }
  const a = buildAlert(jobs);
  if (!a) return out({ sent: false, configured: true, job_ids: [] });
  const url = process.env.DISCORD_WEBHOOK_URL || '';
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) {
    // not configured: mark as handled (sent=false) so enabling Discord later doesn't flood old jobs
    return out({ sent: false, configured: false, job_ids: a.jobIds });
  }
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a.payload),
                                   signal: AbortSignal.timeout(15000) });
    const body = res.ok ? '' : (await res.text()).slice(0, 200);
    out({ sent: res.ok, configured: true, job_ids: res.ok ? a.jobIds : [], http_status: res.status, ...(res.ok ? {} : { error: `Discord HTTP ${res.status} ${body}` }) });
  } catch (e) {
    out({ sent: false, configured: true, job_ids: [], error: 'Discord request failed: ' + (e.cause?.code || e.message) });
  }
}

if (require.main === module) main();
module.exports = { buildAlert };
