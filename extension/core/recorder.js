// Reading a finished game: the summary page's text, GeoGuessr's game data, and the checks between them.
// A game is only recorded when the checks pass. Optional details that don't check out are left empty.
import { MAX_CHANGE, MODES, localDate, localTime, sortKey, cleanGame, cleanRounds } from './games.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------- the summary page
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const toInt = (s) => parseInt(String(s).replace(/[−–]/, '-').replace(/[\s,.]/g, ''), 10);
export function modeFromText(t) {
  const s = String(t || '').toLowerCase();
  if (s.includes('turbo')) return 'Turbo';
  if (s.includes('nmpz')) return 'NMPZ';
  if (/no ?mov|\bnm\b/.test(s)) return 'NM';   // before Moving: "No moving" contains it
  if (/\bmoving\b/.test(s)) return 'Moving';
  return null;
}
export function parsePage(text) {
  const out = { change: null, mode: null, when: null, rating: null, won: null, rounds: null, myHP: null, oppHP: null };
  const c = text.match(/([+\-−–]?\s?\d{1,3})\s*RATING\b/i);
  if (c) { const n = toInt(c[1]); if (Number.isFinite(n) && n !== 0 && Math.abs(n) <= MAX_CHANGE) out.change = n; }
  const h = text.match(/(?:team\s+)?duels\s*[-–—:]\s*([A-Za-z ]{2,20})/i);
  if (h) out.mode = modeFromText(h[1]);
  const d = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(am|pm)?/i);
  if (d) {
    let hr = +d[4];
    if (d[6]) hr = (hr % 12) + (d[6].toLowerCase() === 'pm' ? 12 : 0);
    out.when = new Date(+d[3], MONTHS[d[1].toLowerCase()], +d[2], hr, +d[5]);
  }
  const you = text.match(/\n\s*You\s*\n\s*(\d{3,4})\s*(?:\n|$)/);
  if (you) out.rating = +you[1];
  // the header shows the player's own result first; both words appear in the side panel (one per side)
  const first = text.match(/\b(victory|defeat)!/i);
  if (first) out.won = first[1].toLowerCase() === 'victory';
  // rounds and final HP from the side panel: "ROUND n" blocks, each with both sides' HP
  const rounds = [...text.matchAll(/\bROUND\s+(\d{1,2})\b/gi)].map((m) => +m[1]);
  if (rounds.length) {
    out.rounds = Math.max(...rounds);
    const lastIdx = text.search(new RegExp(`\\bROUND\\s+${out.rounds}\\b`, 'i'));
    const hp = [...text.slice(lastIdx).matchAll(/(\d[\d,.]*)\s*HP\b/gi)].map((m) => toInt(m[1]));
    if (hp.length >= 2) { out.myHP = hp[0]; out.oppHP = hp[1]; }
  }
  return out;
}

// ---------------------------------------------------------------- GeoGuessr's game data
// {before, after} from a player's progressChange. Team duels look only in team-duels progress and duels only in
// duels progress, so one rating is never recorded as the other.
function findRatingChange(obj, team, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return null;
  if (num(obj.ratingBefore) !== null && num(obj.ratingAfter) !== null) return { before: obj.ratingBefore, after: obj.ratingAfter };
  const preferred = team ? ['rankedTeamDuelsProgress', 'teamDuelsProgress', 'competitiveProgress']
                         : ['rankedSystemProgress', 'competitiveProgress', 'rankedDuelsProgress'];
  const avoid = team ? ['rankedSystemProgress', 'rankedDuelsProgress'] : ['rankedTeamDuelsProgress', 'teamDuelsProgress'];
  for (const k of [...preferred, ...Object.keys(obj).filter((x) => !preferred.includes(x) && !avoid.includes(x))]) {
    const hit = findRatingChange(obj[k], team, depth + 1);
    if (hit) return hit;
  }
  return null;
}
function findMapName(game) {
  const o = game.options || {};
  for (const v of [o.map && o.map.name, game.map && game.map.name, o.mapName, game.mapName]) if (typeof v === 'string' && v.trim()) return v.trim();
  const walk = (x, depth) => {
    if (!x || typeof x !== 'object' || depth > 4) return null;
    for (const [k, v] of Object.entries(x)) {
      if (/^map$/i.test(k) && v && typeof v.name === 'string' && v.name.trim()) return v.name.trim();
      if (/^mapName$/i.test(k) && typeof v === 'string' && v.trim()) return v.trim();
    }
    for (const v of Object.values(x)) { const hit = walk(v, depth + 1); if (hit) return hit; }
    return null;
  };
  return walk(game, 0);
}
function detectMode(opts) {
  if (JSON.stringify(opts).toLowerCase().includes('turbo')) return 'Turbo';
  const cgm = String(opts.competitiveGameMode || opts.gameMode || '').toLowerCase();
  if (cgm.includes('nmpz')) return 'NMPZ';
  if (cgm.includes('nomove')) return 'NM';
  const mv = opts.movementOptions || {};
  if (mv.forbidMoving && mv.forbidZooming && mv.forbidRotating) return 'NMPZ';
  if (mv.forbidMoving) return 'NM';
  if (mv.forbidMoving === false) return 'Moving';
  return null;
}
// Every round, or the reason there are none. GeoGuessr's data isn't documented, so the rounds have to agree with
// themselves and with the result before they are believed.
export function parseRounds(game, me) {
  const no = (reason) => ({ rounds: null, reason });
  const teams = game.teams || [], mine = teams.find((t) => (t.players || []).some((p) => p.playerId === me)), theirs = teams.find((t) => t !== mine);
  if (!mine || !theirs) return no('you were not found in the game');
  const a = mine.roundResults, b = theirs.roundResults;
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return no('no list of rounds for both sides');
  const inOrder = (list) => list.slice().sort((x, y) => x.roundNumber - y.roundNumber);
  const A = inOrder(a), B = inOrder(b);
  if (A.some((x, k) => x.roundNumber !== k + 1 || B[k].roundNumber !== k + 1)) return no('round numbers have gaps');
  const score = (t, x) => {
    if (num(x.score) !== null) return x.score;
    if (x.bestGuess && num(x.bestGuess.score) !== null) return x.bestGuess.score;
    const all = (t.players || []).flatMap((p) => p.guesses || []).filter((g) => g.roundNumber === x.roundNumber).map((g) => num(g.score)).filter((v) => v !== null);
    return all.length ? Math.max(...all) : null;
  };
  const info = new Map((game.rounds || []).map((x) => [x.roundNumber, x]));
  const rounds = cleanRounds(A.map((x, k) => {
    const r = info.get(k + 1) || {}, country = r.panorama && r.panorama.countryCode;
    return [score(mine, x), score(theirs, B[k]), num(x.healthAfter), num(B[k].healthAfter), num(x.multiplier) ?? num(r.damageMultiplier) ?? num(r.multiplier), country ? String(country).toLowerCase() : null];
  }));
  if (!rounds) return no('a round has no score');
  // whoever scored less is the one who loses HP, and the last HP is the final HP
  for (let k = 0; k < rounds.length; k++) {
    const [m, t, hp, opp] = rounds[k], [, , hp0, opp0] = k ? rounds[k - 1] : [0, 0, null, null];
    if ((hp !== null && hp0 !== null && hp < hp0 && m >= t) || (opp !== null && opp0 !== null && opp < opp0 && t >= m)) return no(`round ${k + 1}: the HP and the scores disagree`);
  }
  const [m, t, hp, opp] = rounds[rounds.length - 1];
  if ((hp !== null && num(mine.health) !== null && hp !== mine.health) || (opp !== null && num(theirs.health) !== null && opp !== theirs.health)) return no('the last round doesn’t end on the final HP');
  const w = game.result && game.result.winningTeamId;
  if (w && (mine.health === 0 || theirs.health === 0) && (w === mine.id ? m <= t : m >= t)) return no('the last round doesn’t fit the winner');
  return { rounds, reason: null };
}
// when the first round started, by the game's own clock
function startedAt(game) {
  const t = Date.parse((((game && game.rounds) || [])[0] || {}).startTime);
  return t > Date.UTC(2013, 0) && t < Date.now() + 86400000 ? new Date(t) : null;
}
export const isFinished = (game) => !!game && String(game.status).toLowerCase() === 'finished';

function parseGame(game, me, teamUrl) {
  const teams = game.teams || [];
  const has = (t) => (t.players || []).some((p) => p.playerId === me);
  const mine = me ? teams.find(has) : null;
  const theirs = mine ? teams.find((t) => t !== mine) : null;
  const team = teamUrl || teams.some((t) => (t.players || []).length > 1);
  const out = { team, unranked: (game.options || {}).isRated === false, mode: detectMode(game.options || {}), map: findMapName(game),
                change: null, after: null, won: null, myHP: null, oppHP: null, oppRating: null, rounds: null };
  const rc = mine ? findRatingChange(mine.players.find((p) => p.playerId === me).progressChange, team) : null;
  if (rc && rc.after !== rc.before) { out.after = Math.round(rc.after); out.change = out.after - Math.round(rc.before); }
  const opp = ((theirs && theirs.players) || []).map((p) => { const r = findRatingChange(p.progressChange, team); return r ? r.before : num(p.rating); }).filter((v) => v !== null);
  if (opp.length) out.oppRating = Math.round(opp.reduce((a, b) => a + b, 0) / opp.length);
  const w = game.result && game.result.winningTeamId;
  if (w && mine) out.won = w === mine.id;
  if (mine && theirs) { out.myHP = num(mine.health); out.oppHP = num(theirs.health); }
  out.rounds = num(game.currentRoundNumber) || ((mine && mine.roundResults) || []).length || null;
  return out;
}

// ---------------------------------------------------------------- the checks
// Core values must agree or the game is not recorded; an optional value that doesn't check out is left empty.
const NOTHING = { change: null, after: null, won: null, mode: null, map: null, myHP: null, oppHP: null, oppRating: null, rounds: null };
export function verify(apiData, pageData, team) {
  const api = apiData || NOTHING, page = pageData || { ...NOTHING, rating: null };
  const fail = (reason) => ({ ok: false, reason });
  const change = api.change ?? page.change;
  if (change === null) return fail('ELO change not found');
  if (api.change !== null && page.change !== null && api.change !== page.change) return fail(`ELO change differs (game data ${api.change}, page ${page.change})`);
  if (Math.abs(change) > MAX_CHANGE) return fail(`ELO change ${change} looks wrong`);
  for (const [src, won] of [['game data', api.won], ['summary page', page.won]]) {
    if (won !== null && won !== change > 0) return fail(`${src} says ${won ? 'win' : 'loss'} but ELO change is ${change}`);
  }
  // The page's label ("Duels - Turbo") is what GeoGuessr itself calls the game, so it wins. Turbo is no-move with
  // a faster timer, so the game data's movement settings read as NM for it.
  if (api.mode && page.mode && api.mode !== page.mode && page.mode !== 'Turbo' && api.mode !== 'Turbo') return fail(`mode differs (game data ${api.mode}, page ${page.mode})`);
  if (!page.mode && api.mode === 'NM') return fail('mode not confirmed: this could be NM or Turbo, and the summary page wasn’t read');
  const mode = page.mode || api.mode;
  if (!mode) return fail('mode not found');
  if (!MODES.includes(mode)) return fail(`${mode} games are not tracked`);

  // the page's "You" rating is a duels rating, so it can't stand in for a team rating
  const rating = api.after ?? (team ? null : page.rating);
  const rounds = api.rounds !== null && page.rounds !== null && api.rounds !== page.rounds ? null : api.rounds ?? page.rounds;
  let hp = api.myHP ?? page.myHP, oppHp = api.oppHP ?? page.oppHP;
  const differ = api.myHP !== null && page.myHP !== null && (api.myHP !== page.myHP || api.oppHP !== page.oppHP);
  if (differ || hp === null || oppHp === null || (change > 0 ? hp <= oppHp : hp >= oppHp)) hp = oppHp = null;   // the winner must have more left
  return { ok: true, rec: { mode, change, rating, opp: api.oppRating, map: api.map, rounds, hp, oppHp } };
}

// Did the page and the game data contradict each other? Then neither can be trusted alone later.
export const isConflict = (reason) => /differs|says (win|loss)/.test(reason);

// The names of the fields a round is made of, and what stopped it from being read.
function roundShape(data, me) {
  const keys = (x) => (x && typeof x === 'object' ? Object.keys(x).slice(0, 40) : null), team = (data.teams || [])[0] || {}, player = (team.players || [])[0] || {};
  const { rounds, reason } = parseRounds(data, me);
  return { read: rounds ? rounds.length : reason, team: keys(team), result: keys((team.roundResults || [])[0]), round: keys((data.rounds || [])[0]), guess: keys((player.guesses || [])[0]) };
}

// What was read, for a bug report. No player names, ids or places: only what the checks looked at.
export function describe({ team, text, data, me }) {
  const api = data ? parseGame(data, me, team) : null;
  const lines = (text || '').split('\n').map((x) => x.trim()).filter((x) => x.length < 60 && /rating|duels|victory|defeat|moving|nmpz|turbo|\bnm\b/i.test(x));
  const o = (data && data.options) || {};
  const mine = api && me ? (data.teams || []).flatMap((t) => t.players || []).find((p) => p.playerId === me) : null;
  return {
    page: text ? { length: text.length, lines: lines.slice(0, 12), read: parsePage(text) } : 'not read',
    data: data ? { status: data.status, read: api, isRated: o.isRated, mode: o.competitiveGameMode || o.gameMode, movement: o.movementOptions, foundYou: !!mine, progress: mine && mine.progressChange ? Object.keys(mine.progressChange) : null } : 'not read',
    rounds: data ? roundShape(data, me) : 'not read',
    signedIn: !!me,
  };
}

// → { status: 'game', game } | { status: 'unranked' } | { status: 'failed', reason, format }
export function readResult({ id, team, text, data, me, at }) {
  const api = isFinished(data) ? parseGame(data, me, team) : null;
  const page = text ? parsePage(text) : null;
  // a rating that changed proves the game was ranked, whatever the "isRated" flag says
  if (api && api.unranked && api.change === null && !(page && page.change !== null)) return { status: 'unranked' };
  const isTeam = api ? api.team : team;
  const format = isTeam ? 'team' : 'duels';
  const v = verify(api, page, isTeam);
  if (!v.ok) return { status: 'failed', reason: v.reason, format };
  const when = (page && page.when) || startedAt(data) || (at ? new Date(at) : null);
  if (!when) return { status: 'failed', reason: 'date not found', format };
  const date = localDate(when), time = localTime(when);
  const res = cleanGame({ id, format, date, time, t: sortKey(date, time), ...v.rec, r: api ? parseRounds(data, me).rounds : null, src: 'live' });
  return res.ok ? { status: 'game', game: res.game } : { status: 'failed', reason: res.error, format };
}
