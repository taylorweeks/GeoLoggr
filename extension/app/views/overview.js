// Overview: where you stand, what stands out, and the latest games.
import * as S from '../../core/stats.js';
import { FORMATS } from '../../core/games.js';
import { h, int, dec, pct, signed, many, delta, modeTag, day, table, cells, card } from '../ui.js';
import { chip, getBreakdowns, getForecast, getLevel, getMaps, getNow, getSessions, left, ratingChart, sessionTable, tile, xSwitch } from '../pieces.js';

export function overview(app) {
  const { D, ix } = app, now = getNow(app), lvl = getLevel(app);
  const s = S.summary(D, ix), run = S.streaks(D, ix), recent = S.summary(D, ix.slice(-50));
  const peak = ix.reduce((b, i) => (D.after[i] > D.after[b] ? i : b), ix[0]);
  return h('div.grid', null,
    h('section.card.top', null,
      tile(`${FORMATS[app.filter.format]} rating`, int(now), now >= D.after[peak] ? 'Your highest yet' : `Peak ${int(D.after[peak])}, ${day(D.games[peak].date)}`, '.hero'),
      tile('Record', pct(s.winRate, 1), `${int(s.w)} won, ${int(s.l)} lost`),
      tile(`Last ${Math.min(50, ix.length)} games`, delta(recent.net), `${pct(recent.winRate)} won`),
      tile('Net ELO', delta(s.net), `${signed(s.perGame, 2)} a game`),
      tile('Streak', run.current > 0 ? many(run.current, 'win') : many(-run.current, 'loss', 'losses'), `Longest: ${run.bestW} won, ${run.bestL} lost`),
      tile('True level', lvl ? int(lvl.rating) : '–', lvl ? `Likely ${int(lvl.lo)} to ${int(lvl.hi)}` : 'Needs 30 games')),
    h('section.card.c8.fill', null, h('header', null, h('h2', null, 'Rating'), xSwitch(app)), ratingChart(app)),
    card('.c4.fill', 'What stands out', null, findingsList(app)),
    card('.c8.fill', 'By mode', 'Is each mode gaining or losing you rating?', modeTable(app)),
    card('.c4.fill', 'Good to know', null, facts(app, now, lvl)),
    card('.c4.fill', 'Last 20 games', null, lastGames(app)),
    card('.c8.fill', 'Recent sessions', null, sessionTable(app, getSessions(app).list.slice(-6).reverse())));
}

function findingsList(app) {
  const tables = getBreakdowns(app).map((b) => b.rows), tested = tables.flat().some((r) => r.p != null);
  if (!tested) return h('p.soft', null, `Patterns need at least ${app.settings.minGames} games on each side of a comparison. Keep playing.`);
  const list = S.findings([...tables, getMaps(app).rows]).slice(0, 3);
  if (!list.length) return [h('p', null, 'Nothing yet. Every difference in your games so far is small enough to be luck.'), h('p.soft', null, 'That’s a real answer: no mode, hour or habit is clearly costing you rating.')];
  const upper = (t) => t[0].toUpperCase() + t.slice(1);
  return [h('ul.found', null, list.map((r) => h('li', null,
    r.verdict === 'hint' ? 'Maybe: ' : '', h('strong', null, r.verdict === 'hint' ? r.say : upper(r.say)), ' you do ', h('span', { class: r.diff > 0 ? 'pos' : 'neg' }, `${dec(Math.abs(r.diff))} ELO a game ${r.diff > 0 ? 'better' : 'worse'}`), ` than ${r.than || 'the rest of the time'}.`,
    h('div.soft', null, `Likely between ${signed(r.lo, 1)} and ${signed(r.hi, 1)}, from ${many(r.n, 'game')}`)))),
    h('p.foot', null, list.some((r) => r.verdict === 'hint') ? '“Maybe” means it could still be luck. ' : null, h('a', { href: '#breakdowns' }, 'See every comparison'))];
}

function facts(app, now, lvl) {
  const f = getForecast(app), ses = getSessions(app), curve = S.winCurve(app.D, app.ix), out = [];
  const add = (href, title, text) => out.push(h('li', null, h('strong', null, title), ' ', text, ' ', h('a', { href }, 'More')));
  if (lvl) add('#strength', now > lvl.hi ? 'You’re rated above your level.' : now < lvl.lo ? 'You’re rated below your level.' : 'Your rating is about right.', `Your results say ${int(lvl.rating)}, give or take ${int((lvl.hi - lvl.lo) / 2)}.`);
  if (f) { const at = f.steps[50]; add('#outlook', `Swings of ${int(Math.round((at.hi - at.lo) / 20) * 10)} are normal.`, `50 games from now you’ll probably be between ${int(at.lo)} and ${int(at.hi)}.`); }
  if (ses.real.length >= 15 && (ses.endWin < 0.35 || ses.endWin > 0.65)) add('#sessions', ses.endWin < 0.5 ? 'You stop after a loss.' : 'You stop after a win.', `${pct(ses.endWin < 0.5 ? 1 - ses.endWin : ses.endWin)} of your sessions ended that way.`);
  else if (curve.length > 2) { const top = curve[curve.length - 1]; add('#strength', `Beating someone ${int(top.gap)} stronger`, `works out ${pct(top.rate)} of the time for you.`); }
  return out.length ? h('ul.found', null, out) : h('p.soft', null, 'Fills in after 30 games.');
}

const TREND = { clear: { up: '▲ Gaining', down: '▼ Losing' }, hint: { up: '△ Maybe gaining', down: '▽ Maybe losing' }, none: 'About even' };
function modeTable(app) {
  const rows = app.memo('byMode', () => S.byMode(app.D, app.ix, app.settings));
  return [table([left('Mode'), 'Games', 'Win %', 'Break-even', 'ELO / game', 'Net ELO', 'Last 30', left('Verdict')],
    rows.map((r) => h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(modeTag(r.mode), int(r.n), pct(r.winRate, 1), pct(r.breakEven, 1), delta(r.perGame, 2), delta(r.net), delta(r.recent.net), h('td.l', null, chip(r, TREND)))))),
    h('p.foot', null, 'Break-even is the win rate that keeps your rating flat, given what you usually gain and lose.')];
}

function lastGames(app) {
  const { D } = app, ix = app.ix.slice(-20), s = S.summary(D, ix), max = Math.max(...ix.map((i) => Math.abs(D.change[i])));
  return [h('div.run', { role: 'img', 'aria-label': `${s.w} won and ${s.l} lost` }, ix.map((i) => h('span', { class: D.win[i] ? 'w' : 'd', style: { '--h': 48 * Math.abs(D.change[i]) / max + '%' }, title: `${day(D.games[i].date)} · ${D.games[i].mode} · ${signed(D.change[i])}` }))),
    h('p.foot', null, `${s.w} won, ${s.l} lost, `, delta(s.net), ' ELO. Up is a win; height is the ELO change.')];
}
