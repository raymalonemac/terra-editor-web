/**
 * Merges the Worker's buffered visits into usage.csv, keeping one row per visit id.
 * Run by .github/workflows/usage.yml. Reads the export on stdin, rewrites usage.csv.
 */
const fs = require('fs');
const PATH = 'usage.csv';

function parse(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
  if (!lines.length) return { head: [], rows: [] };
  return { head: lines[0].split(','), rows: lines.slice(1).map(l => l.split(',')) };
}

const incoming = parse(fs.readFileSync(0, 'utf8'));
const existing = fs.existsSync(PATH) ? parse(fs.readFileSync(PATH, 'utf8')) : { head: [], rows: [] };

const col = (head, name) => head.indexOf(name);
const byId = new Map();

// older rows have no region/city; they simply stay blank
const pick = (head, r, id) => ({
  id,
  start: r[col(head, 'start')],
  secs: Number(r[col(head, 'secs')]) || 0,
  country: r[col(head, 'country')] || '',
  region: col(head, 'region') >= 0 ? (r[col(head, 'region')] || '') : '',
  city: col(head, 'city') >= 0 ? (r[col(head, 'city')] || '') : '',
  lat: col(head, 'lat') >= 0 ? (r[col(head, 'lat')] || '') : '',
  lon: col(head, 'lon') >= 0 ? (r[col(head, 'lon')] || '') : ''
});

// existing rows first, so a longer duration from the export can replace a shorter one
for (const r of existing.rows) {
  const i = col(existing.head, 'id');
  const id = i >= 0 ? r[i] : r.join('|');
  byId.set(id, pick(existing.head, r, id));
}
for (const r of incoming.rows) {
  const id = r[col(incoming.head, 'id')];
  if (!id) continue;
  const row = pick(incoming.head, r, id);
  const prev = byId.get(id);
  if (!prev || row.secs >= prev.secs) byId.set(id, row);
}

const out = [...byId.values()]
  .filter(r => r.start && !isNaN(new Date(r.start).getTime()))
  .sort((a, b) => a.start.localeCompare(b.start))
  .map(r => [r.id, r.start, r.secs, r.country, r.region, r.city, r.lat, r.lon].join(','));

const content = 'id,start,secs,country,region,city,lat,lon\n' + out.join('\n') + (out.length ? '\n' : '');
const before = fs.existsSync(PATH) ? fs.readFileSync(PATH, 'utf8') : '';
if (before === content) { console.log('no change'); process.exit(0); }
fs.writeFileSync(PATH, content);
console.log('wrote ' + out.length + ' visit(s)');
