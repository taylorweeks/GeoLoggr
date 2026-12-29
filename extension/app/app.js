// The dashboard: loads the games once, keeps the filters, and draws whichever view is open.
import * as db from '../core/db.js';
import * as S from '../core/stats.js';
import { FORMATS, MODES } from '../core/games.js';
import { h, many, card, segments } from './ui.js';
import { overview } from './views/overview.js';
import { progress } from './views/progress.js';
import { sessions } from './views/sessions.js';
import { breakdowns } from './views/breakdowns.js';
import { rounds } from './views/rounds.js';
import { strength } from './views/strength.js';
import { maps } from './views/maps.js';
import { outlook } from './views/outlook.js';
import { games } from './views/games.js';
import { backup, data } from './views/data.js';
import { settings } from './views/settings.js';

const VIEWS = {
  overview: ['Overview', overview], progress: ['Progress', progress], sessions: ['Sessions', sessions], breakdowns: ['Breakdowns', breakdowns],
  rounds: ['Rounds', rounds], strength: ['Strength', strength], maps: ['Maps', maps], outlook: ['Outlook', outlook], games: ['Games', games],
  data: ['Import & export', data], settings: ['Settings', settings],
};
const UNFILTERED = new Set(['data', 'settings']);

export const app = {
  games: [], batches: [], settings: null, skipped: [], gaps: [], allGaps: [], ignoredGaps: [], lastSeen: null, lastBackup: null, noRounds: [],
  D: null, ix: [],                                     // facts about every game; the games that match the filters
  hidden: new Set(), modes: MODES,                     // modes switched off in Settings; the ones to show
  filter: { format: 'duels', modes: new Set(), period: 'all', from: '', to: '' },
  view: 'overview', ui: {}, memo, refresh, render,
};

// Each result is worked out the first time a view needs it, then kept until the games or filters change.
let cache = new Map();
function memo(key, fn) { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); }

const PERIODS = { all: ['All time', {}], d30: ['Last 30 days', { days: 30 }], d90: ['Last 90 days', { days: 90 }], d365: ['Last 12 months', { days: 365 }], n100: ['Last 100 games', { last: 100 }], n500: ['Last 500 games', { last: 500 }], custom: ['Choose dates…', null] };
function applyFilter() {
  const f = app.filter;
  const range = PERIODS[f.period][1] || { from: f.from || null, to: f.to || null };
  app.ix = S.select(app.D, { format: f.format, modes: f.modes, hide: app.hidden, ...range });
  cache = new Map();
}

// Everything again: the games, or a setting that changes how they are read, are different.
async function refresh() {
  const [games, batches, settings] = await Promise.all([db.allGames(), db.allBatches(), db.getSettings(), readState()]);
  Object.assign(app, { games, batches, settings, hidden: db.hiddenModes(settings) });
  app.modes = MODES.filter((m) => !app.hidden.has(m));
  app.filter.modes = new Set([...app.filter.modes].filter((m) => !app.hidden.has(m)));
  showTheme();
  app.D = S.derive(games, settings);
  app.allGaps = Object.keys(FORMATS).flatMap((f) => S.gaps(app.D, f));
  applyFilter();
  render();
}
// Follows the computer until the button is used. Choosing what the computer uses anyway goes back to following it.
const computerDark = matchMedia('(prefers-color-scheme: dark)');
const MOON = 'M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z', SUN = 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4';
function showTheme() {
  const { theme } = app.settings, dark = theme === 'auto' ? computerDark.matches : theme === 'dark', button = document.getElementById('theme');
  if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
  const next = dark ? 'light' : 'dark';
  button.replaceChildren(h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: dark ? SUN : MOON })));
  button.title = `Switch to ${next} mode`;
  button.setAttribute('aria-label', button.title);
  button.onclick = async () => {
    app.settings = await db.saveSettings({ theme: next === (computerDark.matches ? 'dark' : 'light') ? 'auto' : next });
    showTheme();
  };
}
computerDark.addEventListener('change', () => app.settings && showTheme());

// The small things around the games.
async function readState() {
  const { skipped = [], ignoredGaps = [], lastSeen = null, lastBackup = null, noRounds = [] } = await chrome.storage.local.get(['skipped', 'ignoredGaps', 'lastSeen', 'lastBackup', 'noRounds']);
  Object.assign(app, { skipped, ignoredGaps, lastSeen, lastBackup, noRounds });
}

function render() {
  app.gaps = app.allGaps.filter((g) => !app.ignoredGaps.includes(g.key));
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
  const always = UNFILTERED.has(app.view) || (app.view === 'games' && (app.games.length || app.skipped.length));
  document.getElementById('view').replaceChildren(...[always || app.ix.length ? draw(app) : app.games.length ? noMatch() : welcome()].flat().filter(Boolean));
}

const noMatch = () => h('section.card.empty', null, h('h2', null, `No ${FORMATS[app.filter.format].toLowerCase()} match these filters`), h('p', null, 'Try a longer period or more modes, or switch between Duels and Team Duels at the top.'));
const welcome = () => h('section.card.empty', null, h('h2', null, 'No games yet'),
  h('p', null, 'Play a ranked duel or team duel and it appears here by itself. If you already have games in a spreadsheet, or on another computer, bring them in now.'),
  h('div.row', { style: { 'justify-content': 'center' } }, h('a', { href: '#data' }, h('button.btn.main', { tabindex: -1 }, 'Import games'))));

function filters() {
  const box = document.getElementById('filters');
  if (UNFILTERED.has(app.view) || !app.games.length) { box.replaceChildren(); return; }
  const f = app.filter;
  const set = (change) => { Object.assign(f, change); remember(); applyFilter(); render(); };
  const flip = (m) => { const s = new Set(f.modes); if (!s.delete(m)) s.add(m); set({ modes: s.size === app.modes.length ? new Set() : s }); };
  box.replaceChildren(...[
    segments('Type of game', Object.entries(FORMATS), f.format, (format) => set({ format, modes: new Set() })),
    h('select', { 'aria-label': 'Period', onchange: (e) => set({ period: e.target.value }) }, Object.entries(PERIODS).map(([id, [name]]) => h('option', { value: id, selected: f.period === id }, name))),
    f.period === 'custom' ? h('span.row', null, h('input', { type: 'date', 'aria-label': 'From', value: f.from, onchange: (e) => set({ from: e.target.value }) }), 'to', h('input', { type: 'date', 'aria-label': 'To', value: f.to, onchange: (e) => set({ to: e.target.value }) })) : null,
    h('div.seg', { role: 'group', 'aria-label': 'Modes' }, h('button', { type: 'button', 'aria-pressed': String(!f.modes.size), onclick: () => set({ modes: new Set() }) }, 'All modes'),
      app.modes.map((m) => h('button.mode', { type: 'button', class: m, 'aria-pressed': String(f.modes.has(m)), onclick: () => flip(m) }, m))),
  ].filter(Boolean));
}
const remember = () => { const { format, period, from, to } = app.filter; localStorage.setItem('filter', JSON.stringify({ format, period, from, to })); };

// The games only live in this browser, so say so when a good number of them aren't backed up.
function nudge() {
  const last = app.lastBackup, fresh = app.games.length - (last ? last.games : 0);
  const due = app.view !== 'data' && (last ? fresh >= 100 || (fresh > 0 && Date.now() - last.at > 30 * 86400000) : fresh >= 20);
  document.getElementById('nudge').replaceChildren(...(due ? [h('div.nudge', null, last ? `${many(fresh, 'game')} since your last backup.` : 'Your games are only stored in this browser.', h('button.btn.small', { onclick: () => backup(app) }, 'Back up now'))] : []));
}

const viewFromAddress = () => (Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
function go() {
  app.view = viewFromAddress();
  app.ui.importing = false;                             // leaving an import that wasn't confirmed ends it
  render();
  window.scrollTo(0, 0);
}

try {
  const saved = JSON.parse(localStorage.getItem('filter') || '{}');
  if (Object.hasOwn(FORMATS, saved.format)) app.filter.format = saved.format;
  if (Object.hasOwn(PERIODS, saved.period)) Object.assign(app.filter, { period: saved.period, from: saved.from || '', to: saved.to || '' });
} catch (_) { /* start with the defaults */ }
document.getElementById('version').textContent = 'Version ' + chrome.runtime.getManifest().version;
app.view = viewFromAddress();
refresh().then(() => {
  // first visit: open on whichever type has games
  if (!localStorage.getItem('filter') && app.games.length && !app.games.some((g) => g.format === 'duels')) { app.filter.format = 'team'; applyFilter(); render(); }
  addEventListener('hashchange', go);
}, (e) => document.getElementById('view').replaceChildren(card('', 'Your games couldn’t be opened', null, h('p', null, `${e && e.message}. Close other GeoLoggr tabs and reload this one.`))));

// Keeps up with games recorded while the dashboard is open, but not while something is being filled in or fetched.
const occupied = () => app.ui.importing || app.ui.fetching || document.querySelector('dialog[open]') || document.getElementById('paste')?.value
  || (document.hasFocus() && document.activeElement?.matches('textarea, input:not([type=checkbox], [type=file])'));
let timer, everything = false;
function later(all) {
  everything = everything || all;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (occupied()) { later(false); return; }
    const full = everything;
    everything = false;
    if (full) refresh(); else { await readState(); render(); }
  }, 250);
}
db.onChange(() => later(true));
const but = (settings) => JSON.stringify({ ...settings, theme: null });   // the theme changes nothing that has to be worked out again
chrome.storage.local.onChanged.addListener((c) => {
  if (c.lastSeen) app.lastSeen = c.lastSeen.newValue;   // only Settings shows it
  if (c.settings && but(c.settings.oldValue) !== but(c.settings.newValue)) later(true);
  else if (c.skipped || c.ignoredGaps || c.lastBackup || (c.lastSeen && app.view === 'settings')) later(false);
});
