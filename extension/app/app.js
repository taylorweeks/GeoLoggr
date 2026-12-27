// The dashboard: loads the games once, keeps the filters, and draws whichever view is open.
import * as db from '../core/db.js';
import * as S from '../core/stats.js';
import { FORMATS, MODES } from '../core/games.js';
import { h, many, card } from './ui.js';
import * as views from './views.js';
import { gamesView } from './games-view.js';
import { dataView, settingsView, backup } from './data-view.js';

const VIEWS = {
  overview: ['Overview', views.overview], progress: ['Progress', views.progress], breakdowns: ['Breakdowns', views.breakdowns],
  opponents: ['Opponents', views.opponents], maps: ['Maps', views.maps], games: ['Games', gamesView],
  data: ['Import & export', dataView], settings: ['Settings', settingsView],
};
const UNFILTERED = new Set(['data', 'settings']);

export const app = { games: [], batches: [], settings: null, skipped: [], gaps: [], ignoredGaps: [], lastSeen: null, lastBackup: null, D: null, ix: [], filter: { format: 'duels', modes: new Set(), period: 'all', from: '', to: '' }, view: 'overview', ui: {}, memo, refresh, render };

// Each result is worked out the first time a view needs it, then kept until the games or filters change.
let cache = new Map();
function memo(key, fn) { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); }

const PERIODS = { all: ['All time', {}], d30: ['Last 30 days', { days: 30 }], d90: ['Last 90 days', { days: 90 }], d365: ['Last 12 months', { days: 365 }], n100: ['Last 100 games', { last: 100 }], n500: ['Last 500 games', { last: 500 }], custom: ['Choose dates…', null] };
function applyFilter() {
  const f = app.filter;
  const range = PERIODS[f.period][1] || { from: f.from || null, to: f.to || null };
  app.ix = S.select(app.D, { format: f.format, modes: f.modes, ...range });
  cache = new Map();
}

async function refresh() {
  const [games, batches, settings, state] = await Promise.all([db.allGames(), db.allBatches(), db.getSettings(), chrome.storage.local.get(['skipped', 'ignoredGaps', 'lastSeen', 'lastBackup'])]);
  Object.assign(app, { games, batches, settings, skipped: state.skipped || [], ignoredGaps: state.ignoredGaps || [], lastSeen: state.lastSeen || null, lastBackup: state.lastBackup || null });
  if (settings.theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = settings.theme;
  app.D = S.derive(games, settings);
  app.gaps = ['duels', 'team'].flatMap((f) => S.gaps(app.D, f)).filter((g) => !app.ignoredGaps.includes(g.key));
  applyFilter();
  render();
}

function render() {
  const [title, draw] = VIEWS[app.view];
  document.title = `${title} · GeoLoggr`;
  document.getElementById('title').textContent = title;
  const look = app.skipped.length + app.gaps.length;
  document.getElementById('nav').replaceChildren(...Object.entries(VIEWS).flatMap(([id, [name]]) => [
    id === 'data' ? h('hr') : null,
    h('a', { href: '#' + id, 'aria-current': id === app.view ? 'page' : null }, name, id === 'games' && look ? h('span.count', { title: 'Games that need a look' }, look) : null),
  ]).filter(Boolean));
  nudge();
  filters();
  const box = document.getElementById('view');
  if (UNFILTERED.has(app.view) || (app.view === 'games' && (app.games.length || app.skipped.length))) box.replaceChildren(...[draw(app)].flat().filter(Boolean));
  else if (!app.games.length) box.replaceChildren(welcome());
  else if (!app.ix.length) box.replaceChildren(h('section.card.empty', null, h('h2', null, `No ${FORMATS[app.filter.format].toLowerCase()} match these filters`), h('p', null, 'Try a longer period or more modes, or switch between Duels and Team Duels at the top.')));
  else box.replaceChildren(...[draw(app)].flat().filter(Boolean));
}

function welcome() {
  return h('section.card.empty', null, h('h2', null, 'No games yet'),
    h('p', null, 'Play a ranked duel or team duel and it appears here by itself. If you already have games in a spreadsheet, or on another computer, bring them in now.'),
    h('div.row', { style: { 'justify-content': 'center' } }, h('a', { href: '#data' }, h('button.btn.main', { tabindex: -1 }, 'Import games'))));
}

function filters() {
  const box = document.getElementById('filters');
  if (UNFILTERED.has(app.view) || !app.games.length) { box.replaceChildren(); return; }
  const f = app.filter;
  const set = (change) => { Object.assign(f, change); remember(); applyFilter(); render(); };
  const press = (on, props, ...c) => h('button', { type: 'button', 'aria-pressed': String(on), ...props }, ...c);
  box.replaceChildren(...[
    h('div.seg', { role: 'group', 'aria-label': 'Type of game' }, Object.entries(FORMATS).map(([id, name]) => press(f.format === id, { onclick: () => set({ format: id, modes: new Set() }) }, name))),
    h('select', { 'aria-label': 'Period', onchange: (e) => set({ period: e.target.value }) }, Object.entries(PERIODS).map(([id, [name]]) => h('option', { value: id, selected: f.period === id }, name))),
    f.period === 'custom' ? h('span.row', null, h('input', { type: 'date', 'aria-label': 'From', value: f.from, onchange: (e) => set({ from: e.target.value }) }), 'to', h('input', { type: 'date', 'aria-label': 'To', value: f.to, onchange: (e) => set({ to: e.target.value }) })) : null,
    h('div.seg', { role: 'group', 'aria-label': 'Modes' }, press(!f.modes.size, { onclick: () => set({ modes: new Set() }) }, 'All modes'),
      MODES.map((m) => press(f.modes.has(m), { class: 'mode ' + m, onclick: () => { const s = new Set(f.modes); if (!s.delete(m)) s.add(m); set({ modes: s.size === MODES.length ? new Set() : s }); } }, m))),
  ].filter(Boolean));
}
const remember = () => { const { format, period, from, to } = app.filter; localStorage.setItem('filter', JSON.stringify({ format, period, from, to })); };

// The games only live in this browser, so say so when a good number of them aren't backed up.
function nudge() {
  const last = app.lastBackup, fresh = app.games.length - (last ? last.games : 0);
  const due = app.view !== 'data' && (last ? fresh >= 100 || (fresh > 0 && Date.now() - last.at > 30 * 86400000) : fresh >= 20);
  document.getElementById('nudge').replaceChildren(...(due ? [h('div.nudge', null, last ? `${many(fresh, 'game')} since your last backup.` : 'Your games are only stored in this browser.', h('button.btn.small', { onclick: () => backup(app) }, 'Back up now'))] : []));
}

function go() {
  const id = location.hash.slice(1);
  app.view = Object.hasOwn(VIEWS, id) ? id : 'overview';
  render();
  window.scrollTo(0, 0);
}

try {
  const saved = JSON.parse(localStorage.getItem('filter') || '{}');
  if (Object.hasOwn(FORMATS, saved.format)) app.filter.format = saved.format;
  if (Object.hasOwn(PERIODS, saved.period)) Object.assign(app.filter, { period: saved.period, from: saved.from || '', to: saved.to || '' });
} catch (_) { /* start with the defaults */ }
document.getElementById('version').textContent = 'Version ' + chrome.runtime.getManifest().version;
app.view = Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
refresh().then(() => {
  // first visit: open on whichever type has games
  if (!localStorage.getItem('filter') && app.games.length && !app.games.some((g) => g.format === 'duels')) { app.filter.format = 'team'; applyFilter(); render(); }
  addEventListener('hashchange', go);
}, (e) => document.getElementById('view').replaceChildren(card('', 'Your games couldn’t be opened', null, h('p', null, `${e && e.message}. Close other GeoLoggr tabs and reload this one.`))));

// new games recorded while the dashboard is open (not while a dialog or an import is being filled in)
let timer;
const later = () => { clearTimeout(timer); timer = setTimeout(() => (document.querySelector('dialog[open]') || app.ui.importing ? later() : refresh()), 250); };
db.onChange(later);
chrome.storage.onChanged.addListener((c) => { if (c.skipped || c.ignoredGaps || c.settings || c.lastSeen || c.lastBackup) later(); });
