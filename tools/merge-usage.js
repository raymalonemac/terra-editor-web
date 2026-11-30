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

// existing rows first, so a longer duration from the export can replace a shorter one
for (const r of existing.rows) {
  const i = col(existing.head, 'id');
  const id = i >= 0 ? r[i] : r.join('|');
  byId.set(id, { id, start: r[col(existing.head, 'start')], secs: Number(r[col(existing.head, 'secs')]) || 0, country: r[col(existing.head, 'country')] || '' });
}
for (const r of incoming.rows) {
  const id = r[col(incoming.head, 'id')];
  if (!id) continue;
  const row = { id, start: r[col(incoming.head, 'start')], secs: Number(r[col(incoming.head, 'secs')]) || 0, country: r[col(incoming.head, 'country')] || '' };
  const prev = byId.get(id);
  if (!prev || row.secs >= prev.secs) byId.set(id, row);
}

const out = [...byId.values()]
  .filter(r => r.start && !isNaN(new Date(r.start).getTime()))
  .sort((a, b) => a.start.localeCompare(b.start))
  .map(r => [r.id, r.start, r.secs, r.country].join(','));

const content = 'id,start,secs,country\n' + out.join('\n') + (out.length ? '\n' : '');
const before = fs.existsSync(PATH) ? fs.readFileSync(PATH, 'utf8') : '';
if (before === content) { console.log('no change'); process.exit(0); }
fs.writeFileSync(PATH, content);
console.log('wrote ' + out.length + ' visit(s)');
