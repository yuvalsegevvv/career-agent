// Weekly plan, step after check-reading-urls.js (runs inside the n8n container):
//   node check-reading-urls.js < claude.json | node finish-plan.js <prompt file>  > claude.json
// 1. Drops reading items the user already finished (URL in the input's already_learned list).
// 2. Turns the plan's video_searches into real YouTube videos via the official YouTube Data API v3
//    (key in env YOUTUBE_API_KEY; free quota: search = 100 units, details = 1 unit; ~300 units a week).
//    Per search: 5–60 min, not live, not already learned / already picked; best = views + freshness + search rank.
//    Videos are appended to reading[] as { type: 'video', ... }. No key / API error → plan is kept without videos
//    and the reason is stored in video_note.
const fs = require('fs');

const API = 'https://www.googleapis.com/youtube/v3';

/** Canonical key for "same material": YouTube links → yt:<id>; other URLs → host + path without slash/query/hash. */
function materialKey(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, '').toLowerCase();
    if (host === 'youtu.be') return 'yt:' + u.pathname.slice(1, 12);
    if (host.endsWith('youtube.com')) {
      const id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/) || [])[1];
      if (id) return 'yt:' + id;
    }
    return host + u.pathname.replace(/\/+$/, '').toLowerCase();
  } catch { return String(url || '').trim().toLowerCase(); }
}

/** ISO 8601 duration (PT1H2M3S) → minutes, rounded. */
function isoMinutes(d) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d || '');
  if (!m) return null;
  return Math.round(((+m[1] || 0) * 1440) + ((+m[2] || 0) * 60) + (+m[3] || 0) + ((+m[4] || 0) / 60));
}

const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/**
 * Pure: picks the best video for one search. candidates = videos.list items in search-rank order.
 * Returns the chosen item or null.
 */
function pickVideo(candidates, exclude, now = Date.now()) {
  let best = null, bestScore = -Infinity;
  candidates.forEach((v, rank) => {
    const minutes = isoMinutes(v.contentDetails?.duration);
    if (minutes == null || minutes < 5 || minutes > 60) return;
    if (v.snippet?.liveBroadcastContent && v.snippet.liveBroadcastContent !== 'none') return;
    if (exclude.has('yt:' + v.id)) return;
    const views = Number(v.statistics?.viewCount || 0);
    const ageYears = (now - Date.parse(v.snippet?.publishedAt || 0)) / (365.25 * 864e5);
    const score = Math.log10(views + 1) + (ageYears < 2 ? 1 : ageYears < 4 ? 0.5 : 0) + (10 - rank) / 10;
    if (score > bestScore) { best = { ...v, minutes }; bestScore = score; }
  });
  return best;
}

async function yt(path, params, key) {
  const qs = new URLSearchParams({ ...params, key });
  const res = await fetch(`${API}/${path}?${qs}`, { signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`YouTube ${path} HTTP ${res.status}: ${body.error?.message || ''}`.trim());
  return body;
}

async function findVideos(searches, exclude, key) {
  const videos = [], errors = [];
  for (const s of searches) {
    try {
      const found = await yt('search', { part: 'snippet', type: 'video', maxResults: '10', q: s.query, relevanceLanguage: 'en',
                                         safeSearch: 'moderate', videoEmbeddable: 'true' }, key);
      const ids = (found.items || []).map((i) => i.id?.videoId).filter(Boolean);
      if (!ids.length) { errors.push(`no results for "${s.query}"`); continue; }
      const details = await yt('videos', { part: 'snippet,contentDetails,statistics', id: ids.join(',') }, key);
      const byId = new Map((details.items || []).map((v) => [v.id, v]));
      const v = pickVideo(ids.map((id) => byId.get(id)).filter(Boolean), exclude);
      if (!v) { errors.push(`no 5–60 min video for "${s.query}"`); continue; }
      exclude.add('yt:' + v.id);
      videos.push({
        type: 'video', title: decode(v.snippet.title), url: `https://www.youtube.com/watch?v=${v.id}`, skill_id: s.skill_id,
        why: s.why, minutes: v.minutes, channel: decode(v.snippet.channelTitle), video_id: v.id,
        views: Number(v.statistics?.viewCount || 0), published: String(v.snippet.publishedAt || '').slice(0, 10),
        query: s.query, url_status: '200', url_ok: true,
      });
    } catch (e) {
      errors.push(e.message);
      if (/quota|HTTP 40[03]/.test(e.message)) break;           // bad key / quota: no point trying the rest
    }
  }
  return { videos, errors };
}

async function main() {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  let r;
  try { r = JSON.parse(raw); } catch { process.stdout.write(raw); return; }   // not JSON → the parser reports it
  const plan = r?.structured_output;
  if (!plan || !Array.isArray(plan.reading)) { process.stdout.write(raw); return; }

  let learned = [];
  try {
    const text = fs.readFileSync(process.argv[2], 'utf8');
    learned = JSON.parse(text.slice(text.indexOf('\n') + 1)).already_learned || [];
  } catch { /* no input file → nothing to exclude */ }
  const exclude = new Set(learned.filter((x) => x.url).map((x) => materialKey(x.url)));

  const kept = [], dropped = plan.dropped_reading || [];
  for (const x of plan.reading) {
    if (exclude.has(materialKey(x.url))) dropped.push({ ...x, url_status: 'already learned' });
    else kept.push(x);
  }
  plan.reading = kept;
  plan.dropped_reading = dropped;

  const key = process.env.YOUTUBE_API_KEY;
  const searches = Array.isArray(plan.video_searches) ? plan.video_searches : [];
  if (!key) plan.video_note = 'no videos: YOUTUBE_API_KEY is not set';
  else if (searches.length) {
    const { videos, errors } = await findVideos(searches, exclude, key);
    plan.reading.push(...videos);
    if (errors.length) plan.video_note = errors.join('; ').slice(0, 500);
  }
  process.stdout.write(JSON.stringify(r));
}

if (require.main === module) main();
module.exports = { materialKey, isoMinutes, pickVideo };
