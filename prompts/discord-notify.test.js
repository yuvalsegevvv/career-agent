// node --test prompts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { buildMessage, hint } = require('./discord-notify.js');

const plan = {
  plan_id: 1, week_start: '2026-12-06', updated: false,
  skills: [{ name: 'Code review', kind: 'learn', why: 'w', goal: 'Review a diff with 8 planted defects' },
           { name: 'TypeScript', kind: 'learn', why: 'most requested', goal: null }],
  quest: { title: 'ReviewGate', summary: 'Build a CLI', deliverable: 'A repo', hours: 8, steps: 7 },
  coding: { title: 'Interval merging', language: 'TypeScript', minutes: 90 },
  readings: [{ text: 'Google review guide', url: 'https://google.github.io/eng-practices/review/', minutes: 20 }],
  videos: [{ text: 'How I Review AI Code', url: 'https://www.youtube.com/watch?v=x', channel: 'John Kim', minutes: 21 }],
};

test('weekly plan: skills, quest, coding quest, reading and videos, no pings', () => {
  const m = buildMessage({ kind: 'weekly_plan', ref: 'plan:1:1', payload: plan });
  assert.match(m.content, /new weekly plan/);
  const f = Object.fromEntries(m.embeds[0].fields.map((x) => [x.name.split(':')[0], x.value]));
  assert.match(f['🎯 Top skills this week'], /1\. Code review.*planted defects/);
  assert.match(f['🎯 Top skills this week'], /2\. TypeScript.*most requested/);   // falls back to `why`
  assert.match(f['🛠️ Quest'], /Deliverable:\*\* A repo\n7 steps · ~8 h/);
  assert.match(m.embeds[0].fields.find((x) => x.name.startsWith('✍️')).name, /TypeScript/);
  assert.match(f['📖 Reading'], /\[Google review guide\]\(https:\/\/google\.github\.io/);
  assert.match(f['🎬 Watch'], /John Kim \(21 min\)/);
  assert.deepStrictEqual(m.allowed_mentions, { parse: [] });
});

test('weekly plan: regenerated plan says updated; missing parts are left out; limits kept', () => {
  const long = 'x'.repeat(3000);
  const m = buildMessage({ kind: 'weekly_plan', payload: { ...plan, updated: true, coding: null, videos: [],
    readings: [{ text: long, url: 'javascript:alert(1)' }] } });
  assert.match(m.content, /updated/);
  const names = m.embeds[0].fields.map((x) => x.name);
  assert.ok(!names.some((n) => n.startsWith('✍️')) && !names.includes('🎬 Watch'));
  const reading = m.embeds[0].fields.find((x) => x.name === '📖 Reading').value;
  assert.ok(!reading.includes('](') , 'non-http link is not linked');
  for (const f of m.embeds[0].fields) assert.ok(f.value.length <= 1024 && f.name.length <= 256);
});

test('failure: label, count, last error and a hint', () => {
  const m = buildMessage({ kind: 'failure', ref: 'fail:job_screening:5',
    payload: { task: 'job_screening', fails: 3, last_at: '2026-12-08T10:00:00Z', last_error: 'Not logged in · Please run /login' } });
  assert.match(m.content, /Job screening failed 3 times in a row/);
  assert.match(m.embeds[0].description, /Not logged in/);
  assert.match(m.embeds[0].description, /\/login/);
});

test('hints', () => {
  assert.match(hint('skill_ease', 'Claude AI usage limit reached'), /usage limit/);
  assert.match(hint('backup', 'pg_dump: error: could not write'), /disk space/);
  assert.match(hint('job_intake', 'getaddrinfo ENOTFOUND'), /Network/);
  assert.match(hint('x', 'something odd'), /Status page/);
});

test('unknown kind → null', () => {
  assert.strictEqual(buildMessage({ kind: 'other', payload: {} }), null);
  assert.strictEqual(buildMessage(null), null);
});
