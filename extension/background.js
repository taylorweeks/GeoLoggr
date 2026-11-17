// GeoLoggr — service worker
// Always on: finished games from GeoGuessr tabs are queued here and written into the tracker file
// from the background. What gets recorded (duels, team duels) is set with two checkboxes.
const store = chrome.storage.local;

async function settings() {
  const { recordDuels, recordTeam } = await store.get(['recordDuels', 'recordTeam']);
  return { duels: recordDuels !== false, team: recordTeam !== false };   // both on unless unticked
}

// ---------------------------------------------------------------- saving (runs right here in the background)
importScripts('lib/jszip.min.js', 'xlsx-append.js', 'tracker-io.js');
/* global TrackerIO */
const RETRY_MS = 20000;
let saving = null;
let retryTimer = null;
function ensureSaver() {
  if (saving) { saving.again = true; return saving.promise; }
  saving = { again: false };
  saving.promise = (async () => {
    try {
      const state = await TrackerIO.flush();
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      // Excel has the file open, or a write failed: try again shortly (the 1-minute alarm is the backstop).
      if (state && (state.state === 'locked' || state.state === 'error')) retryTimer = setTimeout(() => { retryTimer = null; ensureSaver(); }, RETRY_MS);
    } catch (_) { /* reported through saveState */ }
    const again = saving.again;
    saving = null;
    if (again) return ensureSaver();
  })();
  return saving.promise;
}

chrome.runtime.onInstalled.addListener(async () => {
  updateBadge();
  ensureSaver();
  chrome.alarms.create('save', { periodInMinutes: 1 });
  // connect to GeoGuessr tabs that were already open, so they don't need a refresh
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.geoguessr.com/*' });
    for (const t of tabs) {
      try {
        await chrome.scripting.insertCSS({ target: { tabId: t.id }, files: ['toast.css'] });
        await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content.js'] });
      } catch (_) { /* tab not ready; it connects on its next load */ }
    }
  } catch (_) { /* ignore */ }
});
chrome.runtime.onStartup.addListener(() => { updateBadge(); ensureSaver(); chrome.alarms.create('save', { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'save') return;
  const { pending = [] } = await store.get('pending');
  if (pending.length) ensureSaver();
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    if (msg.type === 'log') reply(await queueGame(msg.entry));
    else if (msg.type === 'fetchJSON') reply(await fetchJSON(msg.url));
    else if (msg.type === 'live') { const s = await settings(); reply({ live: s.duels || s.team, ...s }); }
    else if (msg.type === 'openSession' || msg.type === 'openTracker') reply(await openTrackerTab());
    else if (msg.type === 'save') { await ensureSaver(); reply({ ok: true }); }
    else if (msg.type === 'retry') reply(await retryGame(msg.gameId, msg.link));
    else reply({ ok: false, error: 'unknown message' });
  })();
  return true;
});

// "Record now" on a game that failed a check: forget it was handled, allow it once, reopen its summary.
async function retryGame(gameId, link) {
  const { handled = [], skippedLog = [], retryIds = [] } = await store.get(['handled', 'skippedLog', 'retryIds']);
  await store.set({
    handled: handled.filter((x) => x !== gameId),
    skippedLog: skippedLog.filter((x) => x.gameId !== gameId),
    retryIds: [...retryIds.filter((x) => x !== gameId), gameId].slice(-20),
  });
  if (link) await chrome.tabs.create({ url: link, active: true });
  return { ok: true };
}

// Only GeoGuessr's own servers: the extension never talks to anything else.
const ALLOWED_HOSTS = ['www.geoguessr.com', 'game-server.geoguessr.com'];
async function fetchJSON(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.includes(u.hostname)) return { ok: false, error: 'blocked: not a GeoGuessr address' };
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
    return { ok: true, data: await r.json() };
  } catch (e) { return { ok: false, error: String(e) }; }
}

async function openTrackerTab() {
  const url = chrome.runtime.getURL('session.html');
  const [t] = await chrome.tabs.query({ url });
  if (t) {
    await chrome.tabs.update(t.id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
  return { ok: true };
}

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

async function queueGame(entry) {
  const format = (entry.format === 'Duels' || entry.format === 'Solo') ? 'Duels' : 'Team Duels';
  const allowed = ['NM', 'NMPZ', 'Turbo'];
  if (!allowed.includes(entry.mode)) return { ok: false, error: 'Pick ' + allowed.join(', ') };
  const change = Math.round(Number(entry.change));
  if (!Number.isFinite(change) || change === 0 || Math.abs(change) > 60) return { ok: false, error: 'ELO change must be between −60 and 60' };
  const { pending = [], loggedIds = [] } = await store.get(['pending', 'loggedIds']);
  if (entry.gameId && (pending.some((g) => g.gameId === entry.gameId) || loggedIds.includes(entry.gameId))) {
    return { ok: true, duplicate: true };
  }
  const when = entry.playedAt ? new Date(entry.playedAt) : new Date();
  const key = entry.gameId || `manual-${Date.now()}`;
  pending.push({
    gameId: entry.gameId || null, key, format,
    rating: Number.isFinite(entry.rating) ? entry.rating : '',
    date: localDate(when), time: localTime(when),
    mode: entry.mode, change,
    link: entry.link || '',
    oppRating: Number.isFinite(entry.oppRating) ? entry.oppRating : '',
    map: typeof entry.map === 'string' ? entry.map.trim().slice(0, 80) : '',
    rounds: Number.isInteger(entry.rounds) ? entry.rounds : '',
    myHP: Number.isFinite(entry.myHP) ? entry.myHP : '',
    oppHP: Number.isFinite(entry.oppHP) ? entry.oppHP : '',
  });
  await store.set({ pending });
  ensureSaver();
  return { ok: true, key };
}

// ---------------------------------------------------------------- toolbar badge
// nothing = all saved · number = games waiting · ! = needs your OK to edit the file · OFF = both boxes unticked
async function updateBadge() {
  const { pending = [], saveState } = await store.get(['pending', 'saveState']);
  const s = await settings();
  const on = s.duels || s.team;
  let text = '', color = '#1e7b34';
  if (pending.length && saveState && saveState.state === 'needsPermission') { text = '!'; color = '#b42318'; }
  else if (pending.length) { text = String(pending.length); color = '#eb6834'; }
  else if (!on) { text = 'OFF'; color = '#6b6a66'; }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.pending || changes.recordDuels || changes.recordTeam || changes.saveState)) updateBadge();
});
