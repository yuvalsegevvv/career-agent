// Run: node --test prompts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { buildReminder } = require('./discord-remind.js');

// 4 steps + 2 criteria + 2 readings = 8 checkpoints (rows as the reminder_input view returns them, sql/012)
const ITEMS = [
  ...['s1', 's2', 's3', 's4'].map((text) => ({ grp: 'step', type: 'step', text })),
  ...['c1', 'c2'].map((text) => ({ grp: 'criterion', type: 'criterion', text })),
  { grp: 'reading', type: 'reading', text: 'Doc [x]', url: 'https://example.com/a', minutes: 20 },
  { grp: 'reading', type: 'video', text: 'Vid', url: 'https://www.youtube.com/watch?v=abcdefghijk', minutes: 12 },
];
const row = (ticks, isodow, extra = []) => {
  const done = new Set(ticks.map((t) => t.t + ':' + t.i));
  const all = [...ITEMS, ...extra];
  return { plan_id: 1, week_start: '2026-12-06', isodow, quest_title: 'Bug `Detective`',
           items: all.map((x) => ({ ...x, done: done.has(x.grp + ':' + all.filter((y) => y.grp === x.grp).indexOf(x)) })) };
};
const t = (type, ...idx) => idx.map((i) => ({ t: type, i }));
const coding = (n) => Array.from({ length: n }, (_, i) => ({ grp: 'coding', type: 'criterion', text: 'k' + i }));

test('no plan / all done → no message', () => {
  assert.equal(buildReminder({ plan_id: null }).send, false);
  const all = [...t('step', 0, 1, 2, 3), ...t('criterion', 0, 1), ...t('reading', 0, 1)];
  assert.equal(buildReminder(row(all, 3)).reason, 'everything is done');
});

test('Monday: remind only if at most half is done', () => {
  assert.equal(buildReminder(row(t('step', 0, 1, 2, 3), 1)).send, true);            // 4/8 = half → remind
  const r = buildReminder(row([...t('step', 0, 1, 2, 3), ...t('reading', 0)], 1));  // 5/8 > half → quiet
  assert.equal(r.send, false);
  assert.match(r.reason, /Monday/);
  assert.equal(buildReminder(row([...t('step', 0, 1, 2, 3), ...t('reading', 0)], 1), { force: true }).send, true);
});

test('Wednesday: remind while anything is open', () => {
  const r = buildReminder(row([...t('step', 0, 1, 2, 3), ...t('criterion', 0, 1), ...t('reading', 0)], 3));
  assert.equal(r.send, true);
  assert.equal(r.done, 7);
  const f = r.payload.embeds[0].fields;
  assert.equal(f.length, 1);                                    // only the unwatched video is left
  assert.match(f[0].value, /▶ \[Vid\]\(https:\/\/www\.youtube\.com\/watch\?v=abcdefghijk\) · 12 min/);
});

test('coding quest criteria count as checkpoints and get their own field', () => {
  const r = buildReminder({ ...row([], 3, coding(3)), coding_title: 'Top-K', coding_language: 'TypeScript' });
  assert.equal(r.total, 11);
  const f = r.payload.embeds[0].fields.find((x) => x.name.startsWith('⌨'));
  assert.equal(f.name, '⌨ Coding quest, no AI: Top-K (TypeScript) – 3 left');
  const done = buildReminder({ ...row(t('coding', 0, 1, 2), 3, coding(3)), coding_title: 'x', coding_language: 'Go' });
  assert.equal(done.done, 3);
  assert.ok(!done.payload.embeds[0].fields.some((x) => x.name.startsWith('⌨')));
});

test('message lists open items, strips backticks and brackets, pings @everyone only', () => {
  const p = buildReminder(row([], 3)).payload;
  assert.equal(p.embeds[0].title, 'Weekly plan: 0/8 done (0%)');
  assert.match(p.embeds[0].fields[0].name, /Quest: Bug Detective – 4 steps left/);
  assert.match(p.embeds[0].fields[2].value, /📄 \[Doc x\]\(https:\/\/example\.com\/a\)/);
  assert.equal(p.content, '@everyone');
  assert.deepEqual(p.allowed_mentions, { parse: ['everyone'] });
});
