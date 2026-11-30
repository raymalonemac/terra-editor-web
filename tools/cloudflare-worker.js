/**
 * Visit collector for the TERRA editor.
 *
 * Runs on Cloudflare Workers, not in the page. The browser posts how long a visit lasted;
 * this stamps the country (Cloudflare knows it at the edge, so no IP lookup service is
 * involved) and buffers the row in KV.
 *
 * It holds no credentials. A scheduled GitHub Action reads /export and commits the rows to
 * usage.csv using its own built-in token, so there is no secret to create here and nothing
 * to keep in sync. /export is read-only and returns only what usage.csv already makes
 * public in the repository.
 *
 * Setup: create a KV namespace, bind it as VISITS, deploy. That is all.
 *
 * Nothing identifying is stored: no cookie, no IP, no user agent. A row is a visit id, a
 * timestamp, a duration and the city, region, country and approximate coordinates that
 * Cloudflare resolves at the edge. The coordinates are the city's, rounded to two decimals
 * (about a kilometre), and are only there to place a pin on the map.
 * The location comes from the edge itself, so no address is looked up or kept. Rows expire
 * after 60 days.
 */

const ALLOWED_ORIGINS = ['https://raymalonemac.github.io'];
const TTL_SECONDS = 60 * 60 * 24 * 60;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const head = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: head });

    const url = new URL(request.url);
    if (url.pathname === '/export') return exportCsv(env, head);

    if (request.method !== 'POST') return new Response('ok', { headers: head });
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return new Response('no', { status: 403, headers: head });

    let body = {};
    try { body = JSON.parse(await request.text()); } catch (e) {}
    const secs = Math.round(Math.min(86400, Math.max(0, Number(body.secs) || 0)));
    // the page only reports once someone has interacted and stayed a few seconds; this is the
    // same floor on the server, so a direct POST cannot register a visit the page would not have
    if (secs < 5) return new Response('ok', { headers: head });

    const cf = request.cf || {};
    const country = cf.country || '';
    // commas and quotes would break the plain CSV the export writes, so strip them here
    const round2 = v => { const x = Number(v); return isFinite(x) ? Math.round(x * 100) / 100 : ''; };
    const clean = v => String(v || '').replace(/["',\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const id = String(body.id || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40)
      || (Date.now() + '-' + crypto.randomUUID());
    const key = 'v:' + id;

    // a later, longer report replaces the earlier one rather than adding a second row
    const prev = await env.VISITS.get(key);
    if (prev) {
      try { if (JSON.parse(prev).secs >= secs) return new Response('ok', { headers: head }); } catch (e) {}
    }
    await env.VISITS.put(key, JSON.stringify({
      start: new Date(Date.now() - secs * 1000).toISOString(),
      secs,
      country: /^[A-Z]{2}$/.test(country) ? country : '',
      region: clean(cf.region),
      city: clean(cf.city),
      lat: round2(cf.latitude),
      lon: round2(cf.longitude)
    }), { expirationTtl: TTL_SECONDS });

    return new Response('ok', { headers: head });
  }
};

async function exportCsv(env, head) {
  const rows = [];
  let cursor;
  do {
    const page = await env.VISITS.list({ prefix: 'v:', cursor });
    for (const k of page.keys) {
      const v = await env.VISITS.get(k.name);
      if (!v) continue;
      try {
        const r = JSON.parse(v);
        rows.push([k.name.slice(2), r.start, r.secs, r.country || '', r.region || '', r.city || '',
          r.lat === undefined ? '' : r.lat, r.lon === undefined ? '' : r.lon].join(','));
      } catch (e) {}
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  rows.sort((a, b) => a.split(',')[1].localeCompare(b.split(',')[1]));
  return new Response('id,start,secs,country,region,city,lat,lon\n' + rows.join('\n') + (rows.length ? '\n' : ''), {
    headers: { ...head, 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
