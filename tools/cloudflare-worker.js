/**
 * Visit collector for the TERRA editor.
 *
 * Runs on Cloudflare Workers, not in the page. The browser posts how long a visit lasted;
 * this stamps the country (Cloudflare knows it from the edge, so no IP lookup service is
 * involved) and buffers the row in KV. A daily cron appends the buffered rows to usage.csv
 * in the repository and clears them, so there is one commit a day rather than one per visit.
 *
 * Setup:
 *   1. Create a Worker and paste this in.
 *   2. Create a KV namespace and bind it as  VISITS.
 *   3. Add secrets:  GITHUB_TOKEN  (fine-grained, this repo only, Contents: read and write)
 *   4. Add a Cron Trigger, e.g.  0 4 * * *
 *   5. Put the Worker's URL into ENDPOINT in index.html.
 *
 * Nothing identifying is stored: no id, no cookie, no IP, no user agent. A row is a
 * timestamp, a duration and a two-letter country code.
 */

// A plain Worker secret is a string; a Secrets Store binding is an object read with .get().
async function secret(v) { return (v && typeof v.get === 'function') ? await v.get() : v; }

const REPO = 'raymalonemac/terra-editor-web';
const BRANCH = 'main';
const PATH = 'usage.csv';
const ALLOWED_ORIGINS = [
  'https://raymalonemac.github.io'
];

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const head = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: head });

    // Run the daily flush by hand: /?flush=<FLUSH_KEY>. Useful for testing without waiting
    // for the cron. Does nothing unless FLUSH_KEY is set as a secret and matches.
    const flushKey = new URL(request.url).searchParams.get('flush');
    if (flushKey) {
      let want = null, readErr = '';
      try { want = await secret(env.FLUSH_KEY); } catch (e) { readErr = e.message; }
      if (!want) {
        return new Response('FLUSH_KEY is not reaching this Worker' +
          (readErr ? ' (' + readErr + ')' : '') +
          '. Bound names here: ' + Object.keys(env).join(', '),
          { status: 403, headers: head });
      }
      if (flushKey !== want) return new Response('flush key does not match', { status: 403, headers: head });
      try {
        const n = await flush(env);
        return new Response('flushed ' + n + ' visit(s)', { headers: head });
      } catch (e) {
        return new Response('flush failed: ' + e.message, { status: 500, headers: head });
      }
    }

    if (request.method !== 'POST') return new Response('ok', { headers: head });

    // only accept hits that claim to come from the site
    if (origin && !ALLOWED_ORIGINS.includes(origin)) {
      return new Response('no', { status: 403, headers: head });
    }

    let body = {};
    try { body = JSON.parse(await request.text()); } catch (e) {}
    const secs = Math.round(Math.min(86400, Math.max(0, Number(body.secs) || 0)));
    if (secs < 2) return new Response('ok', { headers: head });   // ignore instant bounces

    const country = (request.cf && request.cf.country) || '';
    const row = {
      start: new Date(Date.now() - secs * 1000).toISOString(),
      secs,
      country: /^[A-Z]{2}$/.test(country) ? country : ''
    };
    // Key on the visit's own id so a later, longer report replaces the earlier one instead of
    // adding a second row. Ids that are not a plain uuid-ish string get their own key.
    const id = String(body.id || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40);
    const key = 'v:' + (id || Date.now() + '-' + crypto.randomUUID());
    const prev = await env.VISITS.get(key);
    if (prev) {
      try { const p = JSON.parse(prev); if (p.secs >= secs) return new Response('ok', { headers: head }); } catch (e) {}
    }
    await env.VISITS.put(key, JSON.stringify(row), { expirationTtl: 60 * 60 * 24 * 60 });

    return new Response('ok', { headers: head });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(flush(env));
  }
};

async function flush(env) {
  const keys = [];
  let cursor;
  do {
    const page = await env.VISITS.list({ prefix: 'v:', cursor });
    keys.push(...page.keys.map(k => k.name));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  if (!keys.length) return 0;

  const rows = [];
  for (const k of keys) {
    const v = await env.VISITS.get(k);
    if (!v) continue;
    try {
      const r = JSON.parse(v);
      rows.push([r.start, r.secs, r.country].join(','));
    } catch (e) {}
  }
  if (!rows.length) return 0;
  rows.sort();

  const token = await secret(env.GITHUB_TOKEN);
  if (!token) throw new Error('GITHUB_TOKEN is not set on this Worker');
  const api = (path, init = {}) => fetch('https://api.github.com/repos/' + REPO + '/contents/' + path, {
    ...init,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'terra-usage-worker',
      ...(init.headers || {})
    }
  });

  const get = await api(PATH + '?ref=' + BRANCH);
  let sha = null, existing = 'start,secs,country\n';
  if (get.status === 200) {
    const cur = await get.json();
    sha = cur.sha;
    existing = atob(cur.content.replace(/\n/g, ''));
    if (!existing.endsWith('\n')) existing += '\n';
  } else if (get.status !== 404) {
    throw new Error('GitHub GET ' + get.status);
  }

  const content = existing + rows.join('\n') + '\n';
  const put = await api(PATH, {
    method: 'PUT',
    body: JSON.stringify({
      message: 'Add ' + rows.length + ' visit' + (rows.length === 1 ? '' : 's'),
      content: btoa(unescape(encodeURIComponent(content))),
      branch: BRANCH,
      ...(sha ? { sha } : {})
    })
  });
  if (!put.ok) throw new Error('GitHub PUT ' + put.status + ' ' + (await put.text()).slice(0, 200));

  // only drop the buffer once the commit succeeded
  for (const k of keys) await env.VISITS.delete(k);
  return rows.length;
}
