// HN "Who is hiring?" thread -> one job per top-level comment. No AI.
// Keeps: posted in the last 168h, first line mentions Israel or an open (not US/EU-only) remote, not senior-only/student.
const cutoff = Date.parse($('Gate: is a run due?').first().json.cutoff);
const IL = /israel|tel[ -]?aviv|herzliy?a|haifa|jerusalem/i;
// Remote only counts when it's explicitly open beyond US/EU (HN posts often say just "REMOTE" but mean US-only).
const OPEN_REMOTE = /worldwide|anywhere|global|emea|international|israel/i;
const NOT_SW = /(sales|appointment setter|marketing|recruit|account executive|\bcsm\b|customer success)/i;
const TOO_SENIOR = /\b(senior|sr\.?|staff|principal|lead|head|manager|director|architect|vp)\b/i;
const JUNIOR = /\b(junior|jr\.?|entry|graduate|new grad)\b/i;
const STUDENT = /\b(student|intern|internship)\b/i;

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;/g, "'").replace(/&#x2F;/g, '/').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = h => decode(String(h || '').replace(/<p>/gi, '\n\n').replace(/<[^>]+>/g, '')).trim();

const thread = $input.first().json;
const out = [];
for (const c of thread.children || []) {
  if (!c.text || !(c.created_at_i * 1000 >= cutoff)) continue;
  const body = text(c.text);
  const first = body.split('\n')[0].slice(0, 300);
  const remote = /remote/i.test(first);
  const openIL = IL.test(first) || (remote && OPEN_REMOTE.test(first));
  if (!openIL) continue;
  if (NOT_SW.test(first)) continue;
  const juniorFlag = JUNIOR.test(first);
  if (STUDENT.test(first) && !juniorFlag) continue;
  if (TOO_SENIOR.test(first) && !juniorFlag) continue;
  out.push({ json: {
    source: 'hn', source_name: thread.title, external_id: String(c.id),
    source_url: `https://news.ycombinator.com/item?id=${c.id}`, apply_url: `https://news.ycombinator.com/item?id=${c.id}`,
    company: first.split('|')[0].trim().slice(0, 200), title: first, location: first,
    is_remote: remote, seniority_hint: juniorFlag ? 'junior' : 'unspecified',
    description: body.slice(0, 20000), posted_at: new Date(c.created_at_i * 1000).toISOString(),
    raw: { thread_id: thread.id, author: c.author },
  } });
}
console.log('hn kept', out.length, 'of', (thread.children || []).length);
return out;
