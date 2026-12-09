// Normalize + filter jobs from all ATS / remote-board sources. No AI.
// Keeps: posted since the cutoff (last 168h, or since the last successful run if that was longer ago – so a
// missed week leaves no gap), software-ish title, Israel or remote-open-to-Israel, not senior/student.
const cutoff = Date.parse($('Gate: is a run due?').first().json.cutoff);

// Title must name a software role (a role noun, not just a topic like "AI" or "platform").
const SW = /(engineer|developer|programmer|full.?stack|front.?end|back.?end|devops|\bsre\b|\bqa\b|tester|data (scientist|engineer|analyst)|machine learning|security researcher|מפתח|מתכנת|מהנדס|בודק)/i;
const NOT_SW = /(sales|pre.?sales|account (executive|manager)|marketing|recruit|talent|legal|counsel|finance|accountant|payroll|\bhr\b|people partner|customer success|office|\bbdr\b|\bsdr\b|receivable|payable|mechanical|electrical|civil|chemical|hardware|rater|trainer|annotat)/i;
const TOO_SENIOR = /\b(senior|sr\.?|staff|principal|lead|leader|head|manager|director|architect|vp|chief|distinguished)\b|בכיר|ראש צוות/i;
const STUDENT = /\b(student|intern|internship|working student)\b|סטודנט/i;
const JUNIOR = /\b(junior|jr\.?|entry|graduate|new grad|associate)\b|ג'וניור|ללא ניסיון/i;
const IL = /israel|tel[ -]?aviv|herzliy?a|haifa|jerusalem|ramat[ -]gan|petah|petach|ra'?anana|netanya|be'?er[ -]?sheva|rehovot|yokneam|hod hasharon|kfar saba|rosh ha'?ayin|modi'?in|ישראל|תל אביב/i;
const OPEN_REMOTE = /worldwide|anywhere|global|emea|international|middle east|^\s*remote\s*$/i;

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = h => !h ? null : decode(decode(String(h))
  .replace(/<(br|\/p|\/div|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim().slice(0, 20000);

// One mapper per source kind -> common shape
const mappers = {
  greenhouse: (b, s) => (b.jobs || []).map(j => ({
    id: j.id, url: j.absolute_url, apply: j.absolute_url, company: s.name, title: j.title,
    location: j.location?.name || '', remote: /remote/i.test(j.location?.name || ''),
    posted: Date.parse(j.first_published || j.updated_at), desc: text(j.content) })),
  lever: (b, s) => (Array.isArray(b) ? b : []).map(j => ({
    id: j.id, url: j.hostedUrl, apply: j.applyUrl, company: s.name, title: j.text,
    location: [...new Set([j.categories?.location, ...(j.categories?.allLocations || [])].filter(Boolean))].join(' / '),
    remote: j.workplaceType === 'remote', posted: j.createdAt,
    desc: [j.descriptionPlain, ...(j.lists || []).map(l => l.text + '\n' + text(l.content)), j.additionalPlain].filter(Boolean).join('\n\n') })),
  ashby: (b, s) => (b.jobs || []).filter(j => j.isListed !== false).map(j => ({
    id: j.id, url: j.jobUrl, apply: j.applyUrl, company: s.name, title: j.title,
    location: [j.location, ...(j.secondaryLocations || []).map(x => x.location || x)].filter(Boolean).join(' / '),
    remote: !!j.isRemote, posted: Date.parse(j.publishedAt), desc: j.descriptionPlain })),
  smartrecruiters: (b, s) => (b.content || []).map(j => ({
    id: j.id, url: `https://jobs.smartrecruiters.com/${j.company?.identifier}/${j.id}`,
    apply: `https://jobs.smartrecruiters.com/${j.company?.identifier}/${j.id}`, company: j.company?.name || s.name, title: j.name,
    location: j.location?.fullLocation || [j.location?.city, j.location?.country].filter(Boolean).join(', '),
    remote: !!j.location?.remote, posted: Date.parse(j.releasedDate), desc: null, level: j.experienceLevel?.id })),
  himalayas: (b) => (b.jobs || []).map(j => {
    const r = j.locationRestrictions || [];
    return { id: j.guid, url: j.guid, apply: j.applicationLink, company: j.companyName, title: j.title,
      location: r.length === 0 ? 'Remote – worldwide' : (r.includes('Israel') ? `Remote – ${r.length} countries incl. Israel` : r.join(', ')),
      remote: true, openIL: r.length === 0 || r.includes('Israel'), posted: j.pubDate * 1000,
      desc: text(j.description), level: (j.seniority || []).join(', ') };
  }),
  jobicy: (b) => (b.jobs || []).map(j => ({
    id: j.id, url: j.url, apply: j.url, company: j.companyName, title: text(j.jobTitle), location: j.jobGeo,
    remote: true, posted: Date.parse(j.pubDate), desc: text(j.jobDescription), level: j.jobLevel })),
  remotive: (b) => (b.jobs || []).map(j => ({
    id: j.id, url: j.url, apply: j.url, company: j.company_name, title: j.title, location: j.candidate_required_location,
    remote: true, posted: Date.parse(j.publication_date + (/[zZ+]/.test(j.publication_date.slice(19)) ? '' : 'Z')), desc: text(j.description) })),
  remoteok: (b) => (Array.isArray(b) ? b : []).filter(j => j.id && j.position).map(j => ({
    id: j.id, url: j.url, apply: j.apply_url || j.url, company: j.company, title: j.position,
    location: j.location || 'Worldwide', remote: true, posted: j.epoch * 1000, desc: text(j.description) })),
};

const sources = $('Get active sources').all();
const out = [];
const stats = {};
$input.all().forEach((item, i) => {
  const s = sources[i].json;
  const st = stats[s.name] = { fetched: 0, kept: 0, status: item.json.statusCode ?? 'error' };
  if (item.json.statusCode !== 200 || !item.json.body) return;
  let jobs;
  try { jobs = mappers[s.kind](item.json.body, s); } catch (e) { st.status = 'parse error: ' + e.message; return; }
  st.fetched = jobs.length;
  for (const j of jobs) {
    const title = (j.title || '').trim();
    const level = String(j.level || '');
    if (!title || !(j.posted >= cutoff)) continue;                      // last 168h only
    if (!SW.test(title) || NOT_SW.test(title)) continue;                 // software roles
    if (STUDENT.test(title) || /intern/i.test(level)) continue;          // no student jobs
    const juniorFlag = JUNIOR.test(title) || /junior|entry/i.test(level);
    if (TOO_SENIOR.test(title) && !juniorFlag) continue;                 // no senior jobs
    if (/senior|mid|director|executive|lead/i.test(level) && !/junior|entry/i.test(level) && level !== 'mid_senior_level') continue;
    const openIL = j.openIL ?? (IL.test(j.location || '') || (j.remote || /remote/i.test(j.location || '')) && OPEN_REMOTE.test(j.location || 'remote'));
    if (!openIL) continue;                                               // Israel or remote open to Israel
    st.kept++;
    out.push({ json: {
      source: s.kind, source_name: s.name, external_id: String(j.id),
      source_url: j.url || null, apply_url: j.apply || j.url || null,
      company: j.company || s.name, title: title.slice(0, 300), location: (j.location || '').slice(0, 300),
      is_remote: !!j.remote, seniority_hint: juniorFlag ? 'junior' : 'unspecified',
      description: j.desc || null, posted_at: new Date(j.posted).toISOString(),
      raw: { source_id: s.id, level: level || null },
    } });
  }
});
console.log('job intake stats', JSON.stringify(stats));
return out;
