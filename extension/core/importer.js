// Turns the rows of any spreadsheet into games: works out which column is which, then reads each row.
import { cleanGame, newId, sortKey, pad, validDate, MODES } from './games.js';

export const FIELDS = [
  { id: 'date', label: 'Date', need: true, names: ['date', 'day', 'played', 'played on', 'date played', 'timestamp', 'datetime', 'date time'] },
  { id: 'time', label: 'Time', names: ['time', 'time played', 'start time', 'hour'] },
  { id: 'format', label: 'Type (Duels / Team Duels)', names: ['type', 'format', 'game type', 'queue', 'duels or team duels'] },
  { id: 'mode', label: 'Mode', names: ['mode', 'game mode', 'gamemode'] },
  { id: 'change', label: 'ELO change', names: ['elo change', 'change', 'rating change', '+/-', 'elo +/-', 'delta', 'elo delta', 'elo diff', 'difference', 'diff', 'gain/loss', 'elo gain', 'points', 'net'] },
  { id: 'rating', label: 'Rating after the game', names: ['rating after', 'rating', 'elo', 'elo after', 'new elo', 'new rating', 'current elo', 'current rating', 'my rating', 'my elo', 'your rating', 'total elo', 'ending elo', 'end elo'] },
  { id: 'result', label: 'Result (W / L)', names: ['result', 'w/l', 'win/loss', 'outcome', 'won', 'win'] },
  { id: 'opp', label: 'Opponent rating', names: ['opponent rating', 'opp rating', 'opponent elo', 'opp elo', 'enemy elo', 'enemy rating'] },
  { id: 'map', label: 'Map', names: ['map', 'map name'] },
  { id: 'rounds', label: 'Rounds', names: ['rounds', 'round', 'number of rounds', '# rounds'] },
  { id: 'hp', label: 'Your HP', names: ['your hp', 'my hp', 'hp', 'hp left'] },
  { id: 'oppHp', label: 'Opponent HP', names: ['opponent hp', 'opp hp', 'enemy hp'] },
  { id: 'link', label: 'Link', names: ['link', 'url', 'game link', 'summary', 'game id'] },
];
const norm = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/[_\s]+/g, ' ').replace(/[:*]/g, '').trim() : '');

export function readMode(v) {
  const s = norm(v).replace(/[-,]/g, ' ');
  if (!s) return null;
  if (s.includes('turbo')) return 'Turbo';
  if (/nmpz|no move no pan|no moving no pan/.test(s)) return 'NMPZ';
  if (/\bnm\b|no ?mov/.test(s)) return 'NM';
  if (/\bmov(e|ing)\b/.test(s)) return 'Moving';
  return null;
}
export function readFormat(v) {
  const s = norm(v);
  if (/team|2v2|duo/.test(s)) return 'team';
  if (/duel|solo|1v1|single/.test(s)) return 'duels';
  return null;
}
const readNumber = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[−–]/g, '-').replace(/\s|elo|hp/gi, '').replace(/,(?=\d{3}\b)/g, '').replace(/^'/, '');
  return /^[+-]?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y, m, d) => { const s = `${+y < 100 ? 2000 + +y : y}-${pad(+m)}-${pad(+d)}`; return validDate(s) ? s : null; };
const slashed = (v) => (typeof v === 'string' ? /^\D{0,10}(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(v.trim()) : null);
const clock = (minutes) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

// → { date, time } (either may be null). opts: dayFirst (12/3 = 12 March), date1904 (old Mac workbooks)
export function readDate(v, { dayFirst = false, date1904 = false } = {}) {
  if (typeof v === 'string' && /^\d{5}(\.\d+)?$/.test(v.trim())) v = Number(v);
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return { date: null, time: null };
    const min = Math.round(v * 1440), day = Math.floor(min / 1440);
    const d = new Date(Date.UTC(1899, 11, 30) + (day + (date1904 ? 1462 : 0)) * 86400000);
    return { date: iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), time: min % 1440 ? clock(min % 1440) : null };
  }
  if (typeof v !== 'string') return { date: null, time: null };
  const s = v.trim();
  let date = null, m;
  if ((m = /(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/.exec(s))) date = iso(m[1], m[2], m[3]);
  else if ((m = slashed(s))) date = dayFirst ? iso(m[3], m[2], m[1]) : iso(m[3], m[1], m[2]);
  else {
    const mon = MONTHS.findIndex((x) => new RegExp(`\\b${x}`, 'i').test(s)) + 1;
    const y = /\b(\d{4})\b/.exec(s), d = /\b(\d{1,2})(?:st|nd|rd|th)?\b(?!:)/i.exec(s);
    if (mon && y && d) date = iso(y[1], mon, d[1]);
  }
  return { date, time: /\d:\d\d/.test(s) ? readTime(s) : null };
}
export function readTime(v) {
  if (typeof v === 'number') return v >= 0 ? clock(Math.round((v % 1) * 1440) % 1440) : null;
  const m = typeof v === 'string' ? /(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap])?/i.exec(v) || /\b(\d{1,2})()\s*([ap])m\b/i.exec(v) : null;
  if (!m) return null;
  let h = +m[1];
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  return h < 24 && +(m[2] || 0) < 60 ? `${pad(h)}:${m[2] || '00'}` : null;
}

// ---------------------------------------------------------------- which column is which
// → { header: row index or -1, columns: { field: index }, modeColumns: { NM: index, … }, format, score }
export function detect(rows, sheetName = '') {
  let best = { header: -1, columns: {}, modeColumns: {}, score: 0 };
  rows.slice(0, 30).forEach((row, r) => {
    const columns = {}, modeColumns = {};
    const names = row.map(norm);
    // exact names first, in the order listed, so "Rating" is preferred over "ELO" when a sheet has both
    for (const f of FIELDS) for (const n of f.names) { const c = names.indexOf(n); if (c >= 0) { columns[f.id] = c; break; } }
    names.forEach((n, c) => { const m = ['nm', 'nmpz', 'turbo', 'moving'].indexOf(n); if (m >= 0 && modeColumns[MODES[m]] === undefined) modeColumns[MODES[m]] = c; });
    const score = Object.keys(columns).length + Object.keys(modeColumns).length;
    if (score > best.score && score >= 2) best = { header: r, columns, modeColumns, score };
  });
  const names = best.header >= 0 ? rows[best.header].map(norm) : [];
  // the ELO column of a GeoLoggr workbook is worked out from the start rating: used where Rating is empty
  const elo = names.indexOf('elo');
  if (elo >= 0 && elo !== best.columns.rating) best.ratingBackup = elo;
  // fill anything important that is still missing by looking at the values
  const body = rows.slice(best.header + 1, best.header + 201);
  const taken = new Set([...Object.values(best.columns), ...Object.values(best.modeColumns)]);
  const width = Math.min(60, Math.max(0, ...body.map((r) => r.length)));
  const find = (id, test) => {
    if (best.columns[id] !== undefined) return;
    for (let c = 0; c < width; c++) {
      if (taken.has(c)) continue;
      const v = body.map((r) => r[c]).filter((x) => x !== null && x !== undefined);
      if (v.length >= 2 && v.length >= body.length * 0.3 && v.filter(test).length >= v.length * 0.9) { best.columns[id] = c; taken.add(c); return; }
    }
  };
  const perMode = Object.keys(best.modeColumns).length > 0;
  find('date', (v) => readDate(v).date || readDate(v, { dayFirst: true }).date);
  if (!perMode) {
    find('mode', (v) => typeof v === 'string' && v.length < 20 && readMode(v));
    if (best.columns.mode !== undefined || best.columns.date !== undefined) {
      const looksLikeChange = (v) => { const n = readNumber(v); return n !== null && n !== 0 && Math.abs(n) <= 100; };
      const c = best.columns.change;
      find('change', looksLikeChange);
      if (c === undefined && best.columns.change !== undefined && !body.some((r) => readNumber(r[best.columns.change]) < 0)) { taken.delete(best.columns.change); delete best.columns.change; }
    }
  }
  find('rating', (v) => { const n = readNumber(v); return n !== null && n >= 300 && n <= 3000; });
  const kinds = new Set(best.columns.format === undefined ? [] : body.map((r) => readFormat(r[best.columns.format])));
  best.format = kinds.size && !kinds.has(null) ? null : readFormat(sheetName);
  return best;
}

export const usable = (d) => d.columns.date !== undefined && (d.columns.change !== undefined || d.columns.rating !== undefined || Object.keys(d.modeColumns).length > 0);

// '12/3/2026' can be December 3 or 12 March. → 'day' or 'month' when some date settles it, 'ask' when none does, null when it doesn't matter
export function dateOrder(rows, det) {
  let any = false;
  for (const row of rows.slice(det.header + 1)) {
    const m = slashed(row[det.columns.date]);
    if (!m) continue;
    if (+m[1] > 12) return 'day';
    if (+m[2] > 12) return 'month';
    if (m[1] !== m[2]) any = true;
  }
  return any ? 'ask' : null;
}

// ---------------------------------------------------------------- rows → games
// opts: { format, mode } used where a row doesn't say · dayFirst · date1904
export function readRows(rows, det, opts = {}) {
  const { columns: c, modeColumns } = det;
  const at = (row, id) => (c[id] === undefined || c[id] === null ? null : row[c[id]] ?? null);
  const modeCols = Object.entries(modeColumns);
  const found = [], problems = [];
  let lastDate = null;
  rows.forEach((row, r) => {
    if (r <= det.header || !row.some((v) => v !== null && v !== undefined && v !== '')) return;
    let mode = null, change = null;
    if (modeCols.length) {
      const filled = modeCols.filter(([, i]) => readNumber(row[i]) !== null);
      if (filled.length > 1) { problems.push({ row: r + 1, reason: 'ELO change filled in under more than one mode' }); return; }
      if (filled.length) { mode = filled[0][0]; change = readNumber(row[filled[0][1]]); }
    }
    if (change === null) change = readNumber(at(row, 'change'));
    if (!mode) mode = readMode(at(row, 'mode'));
    let rating = readNumber(at(row, 'rating'));
    if (rating === null && det.ratingBackup !== undefined) { const v = readNumber(row[det.ratingBackup]); if (v >= 100) rating = v; }
    const own = readDate(at(row, 'date'), opts);
    const dateText = at(row, 'date');
    if (own.date) lastDate = own.date;
    // a row with no result in it is a blank, a note or a row prepared for later: not a game
    if (change === null && (rating === null || c.change !== undefined || modeCols.length)) {
      if (mode && (at(row, 'change') !== null || c.change === undefined && !modeCols.length)) problems.push({ row: r + 1, reason: 'ELO change isn’t a number' });
      return;
    }
    if (dateText !== null && !own.date) { problems.push({ row: r + 1, reason: `can’t read the date “${String(dateText).slice(0, 30)}”` }); return; }
    const result = norm(String(at(row, 'result') ?? ''));
    if (change !== null && change > 0 && /^(l|loss|lost|lose|defeat|0|no|false)$/.test(result)) change = -change;
    const link = /(team-duels|duels)\/([A-Za-z0-9-]{6,64})/.exec(String(at(row, 'link') ?? ''));
    found.push({ row: r + 1, raw: {
      id: link ? link[2] : newId(), format: (link && (link[1] === 'team-duels' ? 'team' : 'duels')) || readFormat(at(row, 'format')) || opts.format || null,
      date: own.date || lastDate, time: readTime(at(row, 'time')) || own.time, mode: mode || opts.mode || null, change, rating,
      opp: readNumber(at(row, 'opp')), map: typeof at(row, 'map') === 'string' ? at(row, 'map').replace(/^'(?=[=+\-@])/, '') : at(row, 'map'),
      rounds: readNumber(at(row, 'rounds')), hp: readNumber(at(row, 'hp')), oppHp: readNumber(at(row, 'oppHp')), src: 'import',
    } });
  });

  // newest-first sheets are turned round so games keep the order they were played in
  let up = 0, down = 0;
  for (let k = 1; k < found.length; k++) { const a = found[k - 1].raw.date, b = found[k].raw.date; if (a && b) { if (b > a) up++; else if (b < a) down++; } }
  const newestFirst = down > up;
  if (newestFirst) found.reverse();

  // no change column: work it out from one rating to the next
  if (c.change === undefined && !modeCols.length) {
    const last = {};
    for (const f of found) {
      const k = f.raw.format, prev = last[k];
      last[k] = f.raw.rating;
      if (prev === undefined) f.skip = 'first rating in the list: there is no earlier one to work out the ELO change from';
      else f.raw.change = f.raw.rating - prev;
    }
  }

  const games = [];
  let carry = null;
  found.forEach(({ row, raw, skip }, k) => {
    if (skip) { problems.push({ row, reason: skip }); return; }
    const res = cleanGame(raw);
    if (!res.ok) { problems.push({ row, reason: res.error }); return; }
    // games without a clock time keep their place in the sheet
    const g = res.game;
    g.t = sortKey(g.date, g.time || (carry && carry.date === g.date ? carry.time : null), k);
    if (g.time) carry = { date: g.date, time: g.time };
    games.push(g);
  });
  problems.sort((a, b) => a.row - b.row);
  return { games, problems, newestFirst };
}
