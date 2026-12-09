// Run: node --test prompts/*.test.js
// Synthetic alert emails shaped like the real ones (job card = link + title, company / location after it).
const test = require('node:test');
const assert = require('node:assert');
const { extractCandidates, merge, buildPrompt, expandUrls } = require('./alert-jobs.js');

const linkedin = { id: 7, site: 'linkedin', subject: '“Junior developer”: 3 new jobs', body_html: `
  <table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc%3D%3D&amp;refId=x">Junior Backend Developer</a>
  <p>Acme Ltd · Tel Aviv-Yafo, Israel (Hybrid)</p></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=dup">View job</a></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4099999999/">Full Stack Engineer</a><p>Beta &amp; Co · Haifa</p></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/search?keywords=junior">See all jobs</a></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/psettings/email-unsubscribe?x=1">Unsubscribe</a></td></tr>
  <tr><td><a href="https://www.example.com/ad">Ad</a></td></tr></table>` };

const indeedTarget = 'https://il.indeed.com/rc/clk?jk=0123456789abcdef&from=ja';
const indeed = { id: 8, site: 'indeed', subject: 'New jobs', body_html:
  `<a href="https://cts.indeed.com/v3/click?u=${encodeURIComponent(indeedTarget)}">Python Developer</a><div>Gamma · Remote</div>` +
  `<a href="https://cts.indeed.com/v3/opaqueToken123">QA Automation Engineer</a><div>Delta · Petah Tikva</div>` };

const drushim = { id: 9, site: 'drushim', subject: 'משרות חדשות', body_html:
  '<div>מפתח/ת Java ג׳וניור</div><div>אפסילון בע״מ · רמת גן</div><a href="https://www.drushim.co.il/job/31234567/abcd1234/?utm_source=mail">צפה במשרה</a>' };

const alljobs = { id: 10, site: 'alljobs', subject: 'סוכן חכם', body_text:
  'Junior C# developer - Zeta, Jerusalem\nhttps://www.alljobs.co.il/Search/UploadSingle.aspx?JobID=9876543&utm=1\n' };

test('LinkedIn: job links by id, duplicates merged, search / unsubscribe / other sites dropped', () => {
  const c = extractCandidates(linkedin);
  const ids = c.filter((x) => x.external_id).map((x) => x.external_id);
  assert.deepEqual(ids, ['4012345678', '4099999999']);
  assert.equal(c[0].url, 'https://www.linkedin.com/jobs/view/4012345678/');
  assert.equal(c[0].anchor, 'Junior Backend Developer');                   // "View job" does not replace the title
  assert.match(c[0].after, /Acme Ltd · Tel Aviv-Yafo/);
  assert.match(c[1].after, /Beta & Co/);                                    // entities decoded
  assert.ok(!c.some((x) => /unsubscribe|example\.com/.test(x.url)));
  assert.ok(c.every((x) => x.key.startsWith('7-')));
});

test('Indeed: job id found inside an encoded tracking link (never requested); opaque links kept for the AI', () => {
  assert.ok(expandUrls(`https://cts.indeed.com/v3/click?u=${encodeURIComponent(indeedTarget)}`).includes(indeedTarget));
  const c = extractCandidates(indeed);
  assert.equal(c[0].external_id, '0123456789abcdef');
  assert.equal(c[0].url, 'https://il.indeed.com/viewjob?jk=0123456789abcdef');
  assert.equal(c[1].external_id, null);
  assert.equal(c[1].url, 'https://cts.indeed.com/v3/opaqueToken123');
});

test('Drushim (Hebrew, title before the link) and AllJobs (plain text)', () => {
  const d = extractCandidates(drushim);
  assert.equal(d[0].external_id, '31234567');
  assert.match(d[0].before, /מפתח\/ת Java/);
  const a = extractCandidates(alljobs);
  assert.equal(a[0].external_id, '9876543');
  assert.match(a[0].before, /Junior C# developer - Zeta/);
});

test('merge: only extracted keys, only jobs with a title; fallback id is stable; every email listed', () => {
  const emails = [linkedin, indeed];
  const cands = [...extractCandidates(linkedin), ...extractCandidates(indeed)];
  const results = [
    { key: '7-1', is_job: true, title: 'Junior Backend Developer', company: 'Acme Ltd', location: 'Tel Aviv', snippet: '' },
    { key: '7-2', is_job: false, title: '', company: '', location: '', snippet: '' },
    { key: '7-99', is_job: true, title: 'Invented', company: 'X', location: '', snippet: '' },
    { key: '8-2', is_job: true, title: 'QA Automation Engineer', company: 'Delta', location: 'Petah Tikva', snippet: '' },
    { key: '8-1', is_job: true, title: '  ', company: '', location: '', snippet: '' },
  ];
  const p = merge(emails, cands, results);
  assert.deepEqual(p.emails.map((e) => e.id), [7, 8]);
  assert.deepEqual(p.emails[0].jobs.map((j) => j.external_id), ['4012345678']);
  const qa = p.emails[1].jobs[0];
  assert.match(qa.external_id, /^t:[0-9a-f]{24}$/);
  assert.equal(qa.url, 'https://cts.indeed.com/v3/opaqueToken123');
  assert.equal(merge(emails, cands, results).emails[1].jobs[0].external_id, qa.external_id);
  assert.deepEqual(merge([drushim], [], []), { emails: [{ id: 9, jobs: [] }] });
});

test('prompt lists each key with its surrounding text', () => {
  const p = buildPrompt([linkedin], extractCandidates(linkedin));
  assert.match(p, /### 7-1 \(job link\)\nlink text: Junior Backend Developer/);
  assert.doesNotMatch(p, /trackingId/);                                     // no raw tracking URLs sent
});
