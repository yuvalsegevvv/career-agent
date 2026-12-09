// Used by the weekly-plan workflow (runs inside the n8n container: node check-reading-urls.js < claude.json > claude.json).
// Reads claude's --output-format json from stdin, checks every reading URL (follows redirects), and writes the same
// JSON back with reading[i].url_status / url_ok. Clearly dead links (404/410/DNS error) are dropped;
// bot-blocked ones (401/403/429) are kept as unverified.
let raw = '';
process.stdin.on('data', c => raw += c).on('end', async () => {
  let r;
  try { r = JSON.parse(raw); } catch { process.stdout.write(raw); return; }       // not JSON → let the parser report it
  const reading = r?.structured_output?.reading;
  if (!Array.isArray(reading)) { process.stdout.write(raw); return; }
  const check = async (url) => {
    for (const method of ['HEAD', 'GET']) {
      try {
        const res = await fetch(url, { method, redirect: 'follow', signal: AbortSignal.timeout(15000),
          headers: { 'User-Agent': 'Mozilla/5.0 (personal reading-list link check)' } });
        if (method === 'HEAD' && (res.status === 405 || res.status === 403 || res.status >= 500)) continue;  // some sites reject HEAD
        return res.status;
      } catch (e) { if (method === 'GET') return 'error: ' + (e.cause?.code || e.name); }
    }
  };
  const checked = await Promise.all(reading.map(async x => {
    const s = /^https?:\/\//.test(x.url || '') ? await check(x.url) : 'error: not a URL';
    return { ...x, url_status: String(s), url_ok: typeof s === 'number' && s < 400 };
  }));
  const dead = x => /^(404|410)$/.test(x.url_status) || /ENOTFOUND|not a URL/.test(x.url_status);
  r.structured_output.reading = checked.filter(x => !dead(x));
  r.structured_output.dropped_reading = checked.filter(dead);
  process.stdout.write(JSON.stringify(r));
});
