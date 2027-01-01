// GeoLoggr — background worker. Sleeps until a GeoGuessr tab reports a finished game, checks it and stores it.
import { allGames, getGame, putGame, updateGame, getSettings, hiddenModes } from './core/db.js';
import { makeBackup } from './core/files.js';
import { describe, isConflict, isFinished, parsePage, parseRounds, readResult } from './core/recorder.js';
import { FORMATS, byTime, fillIn, localDate, planImport } from './core/games.js';

const store = chrome.storage.local;
const DAY = 86400000;
const FRESH_MIN = 15;                 // a summary this recent counts as just played
const HOSTS = ['www.geoguessr.com', 'game-server.geoguessr.com'];

chrome.runtime.onInstalled.addListener(async () => {
  badge();
  // connect to GeoGuessr tabs that were already open, so they don't need a refresh
  for (const t of await chrome.tabs.query({ url: 'https://www.geoguessr.com/*' })) {
    try {
      await chrome.scripting.insertCSS({ target: { tabId: t.id }, files: ['content/toast.css'] });
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content/recorder.js'] });
    } catch (_) { /* tab not ready; it connects on its next load */ }
  }
});
chrome.runtime.onStartup.addListener(() => { badge(); autoBackup(); });

const handlers = { details, asked, summary, finish, watch, watching, fetchJSON, retry, open: openDashboard };
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!Object.hasOwn(handlers, msg.type)) return false;
  handlers[msg.type](msg).then(reply, (e) => reply({ status: 'error', reason: String(e?.message || e) }));
  return true;
});

const status = (text) => store.set({ lastSeen: { at: Date.now(), text } });
const recording = (s, format) => (format === 'team' ? s.recordTeam : s.recordDuels);

// Settles a game: off the lists of games that still need something.
const drop = (key, id) => change(key, [], (list) => list.filter((x) => (x.id ?? x) !== id));

// Changes to the small lists in chrome.storage happen one at a time, so two tabs can't undo each other's.
let queue = Promise.resolve();
function change(key, fallback, fn) {
  const run = queue.then(async () => { const v = (await store.get(key))[key] ?? fallback; await store.set({ [key]: fn(v) }); });
  queue = run.catch(() => {});
  return run;
}

// A game being played: remembered so that it can still be recorded if the tab leaves before the summary shows.
async function watch({ id, team }) {
  const now = Date.now();
  await change('watching', {}, (w) => ({ ...Object.fromEntries(Object.entries(w).filter(([, v]) => now - v.at < 2 * DAY)), [id]: { team, at: now } }));
  status('Watching a game in progress.');
  return { status: 'ok' };
}
async function watching() { return (await store.get('watching')).watching || {}; }
const forget = (id) => change('watching', {}, (w) => { const { [id]: _, ...rest } = w; return rest; });

// Was this game's summary opened with "Record now"? Then whatever happens gets an answer on the page.
const isAsked = async (id) => ((await store.get('wanted')).wanted || []).includes(id);
async function asked({ id }) { return { status: 'ok', asked: await isAsked(id) }; }

// The last "Record now", step by step, for the "Copy report" button.
const trace = (id, step, info) => change('lastTry', null, (t) => {
  const base = t && t.id === id ? t : { id };
  return { ...base, version: chrome.runtime.getManifest().version, at: new Date().toISOString(), [step]: info };
});
const settle = (id) => Promise.all([forget(id), drop('skipped', id), drop('wanted', id)]);
async function already({ id, format }) {
  await settle(id);
  return { status: 'have', label: FORMATS[format], format };
}

// Should the summary page that is open now be recorded? → 'fetch' (yes, send the game data too) or why not
async function summary({ id, team, text }) {
  const saved = await getGame(id);
  if (saved) return already(saved);
  if (await isAsked(id)) return { status: 'fetch' };
  if (!recording(await getSettings(), team ? 'team' : 'duels')) return { status: 'off' };
  const { watching: w = {}, skipped = [] } = await store.get(['watching', 'skipped']);
  if (w[id] || skipped.some((x) => x.id === id)) return { status: 'fetch' };
  const { when } = parsePage(text);
  if (when && Math.abs(Date.now() - when.getTime()) <= FRESH_MIN * 60000) return { status: 'fetch' };
  status('Opened the summary of an older game: left alone.');
  return { status: 'old' };
}

const inFlight = new Set();
async function finish(msg) {
  if (inFlight.has(msg.id)) return { status: 'busy' };
  inFlight.add(msg.id);
  try {
    const saved = await getGame(msg.id);
    if (saved) return await already(saved);
    const wanted = await isAsked(msg.id);
    // a game being tried again keeps the time it was first seen, in case the page doesn't give one
    const before = ((await store.get('skipped')).skipped || []).find((x) => x.id === msg.id);
    const at = before ? before.at : msg.at;
    let res = readResult({ ...msg, at });
    if (wanted) {
      await trace(msg.id, 'summaryPage', { result: res.status, reason: res.reason, ...describe(msg) });
      if (res.status === 'unranked') res = { status: 'failed', format: msg.team ? 'team' : 'duels', reason: 'GeoGuessr says this game was unranked, and no rating change was found' };
    }
    if (res.status === 'unranked') { await forget(msg.id); status('Finished an unranked game: not recorded.'); return res; }
    const format = res.game ? res.game.format : res.format;
    if (!wanted && !recording(await getSettings(), format)) { await forget(msg.id); return { status: 'off' }; }
    const label = FORMATS[format];
    if (res.status === 'failed') {
      await change('skipped', [], (list) => [...list.filter((x) => x.id !== msg.id), { id: msg.id, format, reason: res.reason, at: before ? before.at : Date.now() }].slice(-50));
      await forget(msg.id);
      status(`${label} not recorded: ${res.reason}.`);
      return { status: 'failed', label, format, reason: res.reason };
    }
    return await save(res.game, wanted);
  } finally { inFlight.delete(msg.id); }
}

// asked: you asked for this one, so it may already be here without its link, from a spreadsheet or typed in. Then it takes
// that one's place. A game that was just played is always new.
async function save(game, asked) {
  const [same] = asked ? planImport(await allGames(), [game]).update : [];
  await (same ? putGame(same.game, same.oldId) : putGame(game));
  autoBackup();
  await settle(game.id);
  const label = FORMATS[game.format];
  const { mode, change: c, rating, map } = game;
  const detail = [mode, (c > 0 ? '+' : '−') + Math.abs(c), rating ? '→ ' + rating : '', map || ''].filter(Boolean).join(' · ');
  const quiet = hiddenModes(await getSettings()).has(mode);          // hidden modes are saved without a word
  status(quiet ? `Recorded ${label}.` : `Recorded ${label}: ${detail}.`);
  return { status: 'recorded', label, format: game.format, detail, quiet };
}

// A finished game's data and who you are, without a page: directly, or else through a GeoGuessr tab that is open.
let me = null, meAt = 0;                                            // asked for once, not for every game of a long list
async function readGame(id) {
  const read = async (url) => {
    try { return (await fetchJSON({ url })).data; } catch (e) {
      for (const t of await chrome.tabs.query({ url: 'https://www.geoguessr.com/*' })) {
        const res = await chrome.tabs.sendMessage(t.id, { type: 'read', url }).catch(() => null);
        if (res && res.data) return res.data;
      }
      throw e;
    }
  };
  const data = await read(`https://game-server.geoguessr.com/api/duels/${encodeURIComponent(id)}`);
  if (!me || Date.now() - meAt > 600000) { me = (await read('https://www.geoguessr.com/api/v3/profiles'))?.user?.id || null; meAt = Date.now(); }
  return { data, me };
}

// Adds the rounds to a game that was saved without them. → 'filled' | 'none' (GeoGuessr has no usable rounds) | 'error'
async function details({ id }) {
  const game = await getGame(id);
  if (!game || game.r) return { status: 'filled' };
  const { data, me } = await readGame(id);
  if (!me) throw new Error('you don’t seem to be signed in to GeoGuessr');
  const { rounds, reason } = isFinished(data) ? parseRounds(data, me) : { rounds: null, reason: 'the game isn’t marked as finished' };
  // it has to be the same game that was saved: same number of rounds, same winner
  const [mine, theirs] = rounds ? rounds[rounds.length - 1] : [];
  const fits = (g) => (g.rounds === null || g.rounds === rounds.length) && mine > theirs === g.change > 0;
  const why = reason || (fits(game) ? null : 'the rounds don’t match the saved game');
  if (why) {
    await trace(id, 'rounds', { reason: why, ...describe({ team: game.format === 'team', text: null, data, me }) });
    return { status: 'none', reason: why };
  }
  await updateGame(id, (now) => (fits(now) ? fillIn(now, { r: rounds, rounds: rounds.length }) : null));   // it may have been edited or deleted meanwhile
  return { status: 'filled' };
}

// Once a week, if you turned it on: every game to Downloads/GeoLoggr, one file a month so they don't pile up.
// The file name has a code of its own for each installation, and a new one when many games are gone, so that a backup only
// ever replaces an older backup of the same games. If it fails, Settings says why, and it tries again a day later.
let backingUp = false;
async function autoBackup() {
  if (backingUp) return;
  backingUp = true;
  try {
    const settings = await getSettings(), { lastAuto, backupFailed } = await store.get(['lastAuto', 'backupFailed']), now = Date.now();
    if (!settings.autoBackup || now - (lastAuto?.at ?? 0) < 7 * DAY || now - (backupFailed?.at ?? 0) < DAY) return;
    if (!(await chrome.permissions.contains({ permissions: ['downloads'] }))) throw new Error('Chrome no longer lets GeoLoggr save files. Turn automatic backup off and on again');
    const games = (await allGames()).sort(byTime);
    if (!games.length) return;
    const code = lastAuto && games.length >= lastAuto.games * 0.9 ? lastAuto.code ?? '' : '-' + crypto.randomUUID().slice(0, 4);
    const bytes = new TextEncoder().encode(makeBackup(games, settings));
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    await downloaded(await chrome.downloads.download({ url: 'data:application/json;base64,' + btoa(text), filename: `GeoLoggr/geologgr-backup-${localDate(new Date()).slice(0, 7)}${code}.json`, conflictAction: 'overwrite', saveAs: false }));
    const lastBackup = { at: Date.now(), games: games.length };
    await store.set({ lastAuto: { ...lastBackup, code }, lastBackup });
    await store.remove('backupFailed');
  } catch (e) { await store.set({ backupFailed: { at: Date.now(), reason: e.message } }); } finally { backingUp = false; }
}
// A download has only begun when Chrome gives its number. Waits up to a minute for the file to be there.
async function downloaded(id) {
  for (let tries = 0; tries < 120; tries++) {
    const [file] = await chrome.downloads.search({ id });
    if (file?.state === 'complete') return;
    if (file?.state !== 'in_progress') throw new Error(`Chrome couldn’t save the file (${file?.error ?? 'unknown reason'})`);
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error('the file wasn’t saved within a minute');
}

// "Record now" on a game that failed a check, or a link that was pasted. First straight from GeoGuessr's game data, with no page involved.
// If that isn't enough (NM and Turbo look alike there, or the page disagreed with it), open the summary and read both.
async function retry({ id, format }) {
  const item = ((await store.get('skipped')).skipped || []).find((x) => x.id === id);
  const saved = await getGame(id);
  if (saved) return already(saved);
  if (!item || !isConflict(item.reason)) {
    try {
      const input = { id, team: format === 'team', text: null, ...(await readGame(id)), at: item ? item.at : null }, { data } = input;
      const res = isFinished(data) && readResult(input);
      await trace(id, 'direct', { result: res ? res.status : 'not finished', reason: res && res.reason, ...describe(input) });
      if (res && res.status === 'game') return await save(res.game, true);
    } catch (e) { await trace(id, 'direct', { result: 'could not read', reason: String(e?.message || e) }); }   // the page can still do it
  }
  await change('wanted', [], (list) => [...list.filter((x) => x !== id), id].slice(-20));
  await chrome.tabs.create({ url: `https://www.geoguessr.com/${format === 'team' ? 'team-duels' : 'duels'}/${encodeURIComponent(id)}/summary` });
  return { status: 'opened' };
}

// Backup route for when the page itself isn't allowed to read the game server. GeoGuessr's own servers only.
async function fetchJSON({ url }) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !HOSTS.includes(u.hostname)) throw new Error('not a GeoGuessr address');
  const r = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return { status: 'ok', data: await r.json() };
}

async function openDashboard({ view = '' }) {
  const base = chrome.runtime.getURL('app/index.html');
  const [t] = await chrome.tabs.query({ url: base + '*' });
  if (t) {
    await chrome.tabs.update(t.id, view ? { active: true, url: base + '#' + view } : { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
  } else await chrome.tabs.create({ url: base + (view ? '#' + view : '') });
  return { status: 'ok' };
}

// ---------------------------------------------------------------- toolbar badge
// nothing = all good · ! = a game needs a look · OFF = both boxes unticked
async function badge() {
  const s = await getSettings();
  const { skipped = [] } = await store.get('skipped');
  const [text, color] = !s.recordDuels && !s.recordTeam ? ['OFF', '#6b6a66'] : skipped.length ? ['!', '#b42318'] : ['', '#1e7b34'];
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}
chrome.storage.local.onChanged.addListener((c) => {
  if (c.settings || c.skipped) badge();
  if (c.settings) autoBackup();
});
