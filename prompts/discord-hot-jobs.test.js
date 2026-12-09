// Run: node --test prompts/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { buildAlert } = require('./discord-hot-jobs.js');

const job = (id, extra = {}) => ({
  id, company: 'Acme `Ltd`', title: 'Junior [AI] Engineer', location: 'Tel Aviv', source_url: 'https://boards.greenhouse.io/acme/jobs/1',
  min_years_required: 1, reason: 'Junior role in Israel', score: '0.684', skills_have: 4, skills_total: 5,
  matched: ['Python', 'Docker', 'SQL', 'Git'], missing: ['Kubernetes'], ...extra,
});

test('no jobs → nothing to send', () => {
  assert.equal(buildAlert([]), null);
  assert.equal(buildAlert(null), null);
});

test('one job: ping, link to the post, match, have/missing, cleaned text', () => {
  const { payload, jobIds } = buildAlert([job(32)]);
  assert.match(payload.content, /^@everyone 🔥 \*\*Hot job found\*\*/);
  assert.deepEqual(payload.allowed_mentions, { parse: ['everyone'] });
  const e = payload.embeds[0];
  assert.equal(e.title, '🔥 Junior AI Engineer – Acme Ltd');
  assert.equal(e.url, 'https://boards.greenhouse.io/acme/jobs/1');
  assert.match(e.description, /localhost:3000\/jobs\/32/);
  assert.equal(e.fields[0].value, '68% – you have 4 of 5 skills');
  assert.ok(e.fields.some((f) => f.name === '✗ Missing' && f.value === 'Kubernetes'));
  assert.deepEqual(jobIds, [32]);
});

test('no usable source link → website link; more than 5 jobs → 5 shown, all marked', () => {
  const jobs = Array.from({ length: 7 }, (_, i) => job(i + 1, { source_url: i === 0 ? 'javascript:alert(1)' : null, min_years_required: null }));
  const { payload, jobIds } = buildAlert(jobs);
  assert.equal(payload.embeds.length, 5);
  assert.equal(payload.embeds[0].url, 'http://localhost:3000/jobs/1');
  assert.match(payload.content, /7 hot jobs found/);
  assert.match(payload.content, /showing 5/);
  assert.ok(!payload.embeds[0].fields.some((f) => f.name === 'Experience asked'));
  assert.equal(jobIds.length, 7);
});
