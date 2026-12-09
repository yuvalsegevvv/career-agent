// Discord reminder for unfinished weekly-plan items (runs inside the n8n container):
//   node discord-remind.js <input.json> [--force]
// input.json = one row of the reminder_input view (sql/012): this week's plan titles, its tickable items (with done), Israel weekday.
// Checkpoints = quest steps + quest criteria + coding-quest criteria + readings/videos.
// Rules (user, 2026-12-07): Monday – remind only if at most half of the checkpoints are ticked;
// Wednesday – remind if anything is unticked. Other days (manual/catch-up) use the Wednesday rule; --force = always if unfinished.
// Posts to the Discord webhook in env DISCORD_WEBHOOK_URL (never printed). Prints one JSON line:
// { sent, reason, done, total, http_status?, error? }
const fs = require('fs');

const SITE = 'http://localhost:3000/';
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const plain = (s) => String(s || '').replace(/`/g, '').replace(/\s+/g, ' ').trim();

/** Pure: should we remind, and with what message? */
function buildReminder(row, { force = false } = {}) {
  if (!row || !row.plan_id) return { send: false, reason: 'no plan for this week' };
  const items = row.items || [];
  const open = (grp) => items.filter((x) => x.grp === grp && !x.done).map((x) => ({ x: x.grp === 'reading' ? x : x.text }));
  const steps = open('step'), criteria = open('criterion'), coding = open('coding'), reads = open('reading');
  const quest = { title: row.quest_title || '' };
  const cq = { title: row.coding_title || '', language: row.coding_language || '' };
  const total = items.length;
  const left = steps.length + criteria.length + reads.length + coding.length;
  const done = total - left;
  const base = { done, total };
  if (!left) return { ...base, send: false, reason: 'everything is done' };
  if (!force && row.isodow === 1 && done * 2 > total) return { ...base, send: false, reason: 'more than half is done (Monday rule)' };

  const pct = total ? Math.round((done / total) * 100) : 0;
  const intro = row.isodow === 1 ? 'Start of the week – here is what is left.' : row.isodow === 3 ? 'Two workdays left this week.' : 'Still open this week:';
  const list = (items, fmt, max) => {
    const lines = items.slice(0, max).map(fmt);
    if (items.length > max) lines.push(`…and ${items.length - max} more`);
    return cut(lines.join('\n'), 1024);
  };
  const fields = [];
  if (steps.length) fields.push({ name: cut(`🛠 Quest: ${plain(quest.title)} – ${steps.length} step${steps.length === 1 ? '' : 's'} left`, 256),
                                 value: list(steps, ({ x }) => `☐ ${cut(plain(x), 110)}`, 6) });
  if (criteria.length) fields.push({ name: `✅ Acceptance criteria – ${criteria.length} left`, value: list(criteria, ({ x }) => `☐ ${cut(plain(x), 110)}`, 4) });
  if (coding.length) fields.push({ name: cut(`⌨ Coding quest, no AI: ${plain(cq.title)} (${plain(cq.language)}) – ${coding.length} left`, 256),
                                  value: list(coding, ({ x }) => `☐ ${cut(plain(x), 110)}`, 4) });
  if (reads.length) fields.push({ name: `📚 Reading & videos – ${reads.length} left`,
    value: list(reads, ({ x }) => `${x.type === 'video' ? '▶' : '📄'} [${cut(plain(x.text).replace(/[[\]]/g, ''), 90)}](${x.url}) · ${x.minutes} min`, 6) });

  return {
    ...base, send: true, reason: 'unfinished items',
    payload: {
      username: 'Career Agent',
      content: '@everyone',                                   // user request: ping (only the user is in the server)
      embeds: [{
        title: cut(`Weekly plan: ${done}/${total} done (${pct}%)`, 256),
        description: `${intro}\nOpen the plan to tick items: ${SITE}`,
        color: pct < 50 ? 0xe67e22 : 0x2ecc71,
        fields,
        footer: { text: `Week of ${row.week_start}` },
      }],
      allowed_mentions: { parse: ['everyone'] },               // only the fixed @everyone above; plan text sits in embeds, which never ping
    },
  };
}

async function main() {
  const [file, flag] = process.argv.slice(2);
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  let row;
  try { row = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return out({ sent: false, error: 'bad input: ' + e.message }); }
  const r = buildReminder(row, { force: flag === '--force' });
  if (!r.send) return out({ sent: false, reason: r.reason, done: r.done, total: r.total });
  const url = process.env.DISCORD_WEBHOOK_URL || '';
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) {
    return out({ sent: false, reason: r.reason, done: r.done, total: r.total, error: 'DISCORD_WEBHOOK_URL is missing or not a Discord webhook URL' });
  }
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r.payload),
                                   signal: AbortSignal.timeout(15000) });
    const body = res.ok ? '' : (await res.text()).slice(0, 200);
    out({ sent: res.ok, reason: r.reason, done: r.done, total: r.total, http_status: res.status, ...(res.ok ? {} : { error: `Discord HTTP ${res.status} ${body}` }) });
  } catch (e) {
    out({ sent: false, reason: r.reason, done: r.done, total: r.total, error: 'Discord request failed: ' + (e.cause?.code || e.message) });
  }
}

if (require.main === module) main();
module.exports = { buildReminder };
