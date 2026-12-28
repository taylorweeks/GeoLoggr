// What a stored game looks like, how untrusted input becomes one, and how two sets of games are merged.
//
// Game: { id, format: 'duels'|'team', date: 'YYYY-MM-DD', time: 'HH:MM'|null, t, mode, change,
//         rating (after) | null, opp | null, map | null, rounds | null, hp | null, oppHp | null,
//         r: rounds | null, src: 'live'|'import'|'manual', batch | null }
// Rounds: one [your score, their score, your HP after, their HP after, damage multiplier, country] for each round,
// in order; in team duels a score is the team's best guess. The last four can be null.
// id is GeoGuessr's own game id, or 'x-…' for games that came without one (old spreadsheets, manual entries).
// t is the wall-clock time as a sortable number; it doesn't depend on the computer's time zone.

export const FORMATS = { duels: 'Duels', team: 'Team Duels' };
export const MODES = ['NM', 'NMPZ', 'Turbo', 'Moving'];
export const MAX_CHANGE = 100;   // a bigger ELO change than this is treated as a reading mistake

const int = (v, lo, hi) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};
// All of the rounds or none: a list with a hole in it would quietly skew every average.
export function cleanRounds(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 50) return null;
  const out = raw.map((x) => {
    if (!Array.isArray(x)) return null;
    const mine = int(x[0], 0, 5000), theirs = int(x[1], 0, 5000), mult = Number(x[4]);
    if (mine === null || theirs === null) return null;
    return [mine, theirs, int(x[2], 0, 20000), int(x[3], 0, 20000), x[4] !== null && mult > 0 && mult <= 100 ? mult : null, /^[a-z]{2}$/.test(x[5]) ? x[5] : null];
  });
  return out.includes(null) ? null : out;
}
export const pad = (n) => String(n).padStart(2, '0');
export const newId = () => 'x-' + crypto.randomUUID();
export const hasRealId = (g) => !g.id.startsWith('x-');
export const linkFor = (g) => (hasRealId(g) ? `https://www.geoguessr.com/${g.format === 'team' ? 'team-duels' : 'duels'}/${g.id}/summary` : null);

export function validDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return +m[1] >= 2013 && +m[1] <= 2100 && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const validTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');

export function sortKey(date, time, order = 0) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time ? time.split(':').map(Number) : [0, 0];
  return Date.UTC(y, m - 1, d, h, mi) + (order % 60000);
}
export const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Checks every field of a game from anywhere (page, spreadsheet, backup, form).
// Required fields must be right; optional ones that aren't are left empty.
export function cleanGame(raw) {
  const fail = (error) => ({ ok: false, error });
  if (!raw || typeof raw !== 'object') return fail('not a game');
  if (!Object.hasOwn(FORMATS, raw.format)) return fail('type (Duels or Team Duels) is missing');
  if (!validDate(raw.date)) return fail('date is missing or not a real date');
  if (!MODES.includes(raw.mode)) return fail('mode is missing or unknown');
  const change = Math.round(Number(raw.change));
  if (raw.change === null || raw.change === '' || !Number.isFinite(change)) return fail('ELO change is missing');
  if (change === 0) return fail('ELO change is 0, so there is no win or loss to record');
  if (Math.abs(change) > MAX_CHANGE) return fail(`ELO change ${change} is larger than ${MAX_CHANGE}`);
  const time = validTime(raw.time) ? raw.time : null;
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9-]{6,64}$/.test(raw.id) ? raw.id : newId();
  let hp = int(raw.hp, 0, 20000), oppHp = int(raw.oppHp, 0, 20000);
  if (hp === null || oppHp === null) hp = oppHp = null;
  const map = typeof raw.map === 'string' || typeof raw.map === 'number' ? String(raw.map).trim().slice(0, 80) || null : null;
  // keep a stored sort key only if it belongs to this date
  const day = sortKey(raw.date, null);
  const t = Number.isFinite(raw.t) && raw.t >= day && raw.t < day + 86400000 ? raw.t : sortKey(raw.date, time);
  return { ok: true, game: {
    id, format: raw.format, date: raw.date, time, t, mode: raw.mode, change,
    rating: int(raw.rating, 1, 5000), opp: int(raw.opp, 1, 5000), map, rounds: int(raw.rounds, 1, 50), hp, oppHp, r: cleanRounds(raw.r),
    src: ['live', 'import', 'manual'].includes(raw.src) ? raw.src : 'import',
    batch: typeof raw.batch === 'string' ? raw.batch.slice(0, 64) : null,
  } };
}

export const byTime = (a, b) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const minutes = (time) => +time.slice(0, 2) * 60 + +time.slice(3);
function conflict(a, b) {
  if (a.time && b.time && Math.abs(minutes(a.time) - minutes(b.time)) > 2) return true;
  if (a.rating !== null && b.rating !== null && a.rating !== b.rating) return true;
  return !!(a.map && b.map && a.map.toLowerCase() !== b.map.toLowerCase());
}
const OPTIONAL = ['time', 'rating', 'opp', 'map', 'rounds', 'hp', 'oppHp', 'r'];
export function fillIn(old, add) {
  const out = { ...old };
  let changed = false;
  for (const k of OPTIONAL) if ((out[k] ?? null) === null && (add[k] ?? null) !== null) { out[k] = add[k]; changed = true; }
  if (!hasRealId(old) && hasRealId(add)) { out.id = add.id; changed = true; }
  if (old.time === null && out.time !== null) out.t = sortKey(out.date, out.time, old.t % 60000);
  return changed ? out : null;
}

// Works out what importing `incoming` would do, without doing it. Nothing already stored is ever overwritten:
// a game that is already here only gets its empty fields filled in.
// Same game = same id; or, when one of the two has no GeoGuessr id, same type, date, mode and ELO change with
// nothing that contradicts it. Each stored game can match only one incoming game, so two identical-looking
// games on one day stay two games.
export function planImport(existing, incoming) {
  const byId = new Map(existing.map((g) => [g.id, g]));
  const claimed = new Set();
  const plan = { add: [], update: [], same: 0 };
  const settle = (old, g) => {
    claimed.add(old.id);
    const merged = fillIn(old, g);
    if (merged) plan.update.push({ oldId: old.id, game: merged }); else plan.same++;
  };
  const rest = [];
  const seen = new Set();
  for (const g of incoming) {
    if (seen.has(g.id)) { plan.same++; continue; }   // the same game twice in one file
    seen.add(g.id);
    const old = byId.get(g.id);
    if (old) settle(old, g); else rest.push(g);
  }
  const key = (g) => `${g.format}|${g.date}|${g.mode}|${g.change}`;
  const pool = new Map();
  for (const g of existing) if (!claimed.has(g.id)) { const k = key(g); if (!pool.has(k)) pool.set(k, []); pool.get(k).push(g); }
  for (const list of pool.values()) list.sort(byTime);
  for (const g of rest.sort(byTime)) {
    const list = pool.get(key(g)) || [];
    const old = list.find((o) => !claimed.has(o.id) && !(hasRealId(o) && hasRealId(g)) && !conflict(o, g));
    if (old) settle(old, g); else plan.add.push(g);
  }
  return plan;
}
