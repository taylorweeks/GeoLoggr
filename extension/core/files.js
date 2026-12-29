// Reading and writing files: .xlsx (read only), .csv/.tsv/pasted cells, and GeoLoggr's own backup.
// No libraries: .xlsx files are zip archives of XML, and the browser can unzip by itself.

// ---------------------------------------------------------------- .xlsx
const LIMIT = 300 * 1024 * 1024;   // refuse to unpack anything absurd

function zipEntries(buffer) {
  const v = new DataView(buffer);
  let e = buffer.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This isn’t a readable .xlsx file.');
  const out = new Map();
  let p = v.getUint32(e + 16, true);
  for (let k = v.getUint16(e + 10, true); k > 0; k--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('This .xlsx file is damaged.');
    const nameLen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
    out.set(name.replace(/^\//, ''), { method: v.getUint16(p + 10, true), packed: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
async function unzip(buffer, entry) {
  if (!entry) return null;
  if (entry.size > LIMIT) throw new Error('This file is too large to read.');
  const v = new DataView(buffer);
  const from = entry.at + 30 + v.getUint16(entry.at + 26, true) + v.getUint16(entry.at + 28, true);
  const bytes = new Uint8Array(buffer, from, entry.packed);
  if (entry.method === 0) return new TextDecoder().decode(bytes);
  if (entry.method !== 8) throw new Error('This .xlsx file uses compression that can’t be read.');
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}

const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const unescapeXml = (s) => (s.includes('&') ? s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_, h, d, n) => {
  if (n) return ENTITIES[n.toLowerCase()];
  const c = parseInt(h || d, h ? 16 : 10);
  return c <= 0x10ffff ? String.fromCodePoint(c) : '';
}) : s);
const patterns = {};                // one per attribute name: making a pattern costs more than using it, and sheets have many cells
const attr = (tag, name) => { const m = (patterns[name] ||= new RegExp(`(?:^|\\s)${name}="([^"]*)"`)).exec(tag); return m ? unescapeXml(m[1]) : null; };
const textOf = (xml) => { let s = ''; for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) s += unescapeXml(m[1]); return s; };
const colIndex = (ref) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65) break; n = n * 26 + c - 64; } return n - 1; };
// some programs write <x:row> instead of <row>
const plain = (xml) => (xml && /<x:(?:workbook|worksheet|sst)\b/.test(xml) ? xml.replace(/<(\/?)x:/g, '<$1') : xml);

// returns { date1904, sheets: [{ name, rows() }] }; a sheet is only unpacked when its rows are asked for
export async function openXlsx(buffer) {
  const zip = zipEntries(buffer);
  const read = async (name) => plain(await unzip(buffer, zip.get(name)));
  const book = await read('xl/workbook.xml');
  if (!book) throw new Error('This isn’t an Excel workbook.');
  const rels = new Map([...((await read('xl/_rels/workbook.xml.rels')) || '').matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
  let shared = null;
  const sheets = [...book.matchAll(/<sheet\b([^>]*)>/g)].filter((m) => !/hidden/i.test(attr(m[1], 'state') || '')).map((m) => {
    const target = rels.get(attr(m[1], '[\\w]+:id')) || '';
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    return { name: attr(m[1], 'name') || 'Sheet', rows: async () => {
      if (!shared) shared = [...((await read('xl/sharedStrings.xml')) || '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((x) => textOf(x[1] || ''));
      return sheetRows((await read(path)) || '', shared);
    } };
  });
  return { date1904: /<workbookPr\b[^>]*date1904="(?:1|true)"/.test(book), sheets };
}

function sheetRows(xml, shared) {
  const rows = [];
  for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const at = Number(attr(r[1], 'r')) || rows.length + 1;
    if (at > 200000) break;
    while (rows.length < at) rows.push([]);
    const row = rows[at - 1];
    for (const c of (r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], 'r');
      const col = ref ? colIndex(ref) : row.length;
      if (col < 0 || col > 500 || !c[2]) continue;
      const type = attr(c[1], 't');
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(c[2]);
      let value = null;
      if (type === 'inlineStr') value = textOf(c[2]);
      else if (v && type === 's') value = shared[+v[1]] ?? null;
      else if (v && type === 'str') value = unescapeXml(v[1]);
      else if (v && type === 'd') value = v[1];
      else if (v && type !== 'e' && type !== 'b') value = Number(v[1]);
      if (value !== null && value !== '') { while (row.length < col) row.push(null); row[col] = value; }
    }
  }
  return rows;
}

// ---------------------------------------------------------------- .csv, .tsv and pasted cells
export function parseDelimited(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.slice(0, 5000).split(/\r?\n/).slice(0, 5).join('\n');
  const sep = ['\t', ';', ','].map((s) => [s, head.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false, started = false;
  const endCell = () => { row.push(cell === '' ? null : cell); cell = ''; started = false; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"' && !started) { quoted = true; started = true; }
    else if (ch === sep) endCell();
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endCell(); rows.push(row); row = []; }
    else { cell += ch; started = true; }
  }
  if (cell !== '' || row.length) { endCell(); rows.push(row); }
  return rows;
}

const CSV_COLUMNS = [
  ['Date', (g) => g.date], ['Time', (g) => g.time], ['Type', (g) => (g.format === 'team' ? 'Team Duels' : 'Duels')], ['Mode', (g) => g.mode], ['Map', (g) => g.map],
  ['ELO change', (g) => g.change], ['Rating after', (g) => g.rating], ['Opponent rating', (g) => g.opp], ['Rounds', (g) => g.rounds],
  ['Your HP', (g) => g.hp], ['Opponent HP', (g) => g.oppHp], ['Link', (g) => g.link],
];
export function toCsv(games) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s;   // so a spreadsheet never runs a map name as a formula
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [CSV_COLUMNS.map(([n]) => n).join(','), ...games.map((g) => CSV_COLUMNS.map(([, get]) => cell(get(g))).join(','))].join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- backup
export const makeBackup = (games, settings) => JSON.stringify({ app: 'GeoLoggr', version: 1, exported: new Date().toISOString(), settings, games });
export function readBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch (_) { throw new Error('This backup file is damaged or incomplete.'); }
  if (!data || data.app !== 'GeoLoggr' || !Array.isArray(data.games)) throw new Error('This file isn’t a GeoLoggr backup.');
  if (data.version > 1) throw new Error('This backup was made by a newer version of GeoLoggr. Update the extension on this computer first.');
  return data;
}
