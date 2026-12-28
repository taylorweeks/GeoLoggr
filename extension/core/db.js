// Storage. Games and import history live in IndexedDB, shared by the background worker, popup and dashboard.
// Settings and small bits of state live in chrome.storage.local.
const DB = 'geologgr';
let opening = null;

function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('games', { keyPath: 'id' });
        r.result.createObjectStore('batches', { keyPath: 'id' });
      };
      r.onsuccess = () => {
        r.result.onversionchange = () => { r.result.close(); opening = null; };
        resolve(r.result);
      };
      r.onerror = () => { opening = null; reject(r.error); };
    });
  }
  return opening;
}

const result = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

// Runs fn inside one transaction: either everything it does is saved, or nothing is.
async function write(stores, fn) {
  const db = await open();
  const out = await new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    let value;
    tx.oncomplete = () => resolve(value);
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('Could not save'));
    Promise.resolve(fn(tx)).then((v) => { value = v; }, (e) => { try { tx.abort(); } catch (_) { /* already over */ } reject(e); });
  });
  announce();
  return out;
}

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('geologgr');
const announce = () => channel && channel.postMessage('games');
export const onChange = (fn) => channel && channel.addEventListener('message', fn);

export async function allGames() { return result((await open()).transaction('games').objectStore('games').getAll()); }
export async function getGame(id) { return result((await open()).transaction('games').objectStore('games').get(id)); }
export async function allBatches() { return result((await open()).transaction('batches').objectStore('batches').getAll()); }

export const putGame = (game, oldId = null) => write(['games'], (tx) => {
  const s = tx.objectStore('games');
  if (oldId && oldId !== game.id) s.delete(oldId);
  s.put(game);
});
export const deleteGame = (id) => write(['games'], (tx) => { tx.objectStore('games').delete(id); });

export const applyImport = (plan, batch) => write(['games', 'batches'], (tx) => {
  const s = tx.objectStore('games');
  for (const { oldId, game } of plan.update) { if (oldId !== game.id) s.delete(oldId); s.put(game); }
  for (const g of plan.add) s.put({ ...g, batch: batch.id });
  tx.objectStore('batches').put(batch);
});
export const undoImport = (batchId) => write(['games', 'batches'], async (tx) => {
  const s = tx.objectStore('games');
  let n = 0;
  for (const g of await result(s.getAll())) if (g.batch === batchId) { s.delete(g.id); n++; }
  tx.objectStore('batches').delete(batchId);
  return n;
});
export const deleteEverything = () => write(['games', 'batches'], (tx) => { tx.objectStore('games').clear(); tx.objectStore('batches').clear(); });

// ---------------------------------------------------------------- settings
const DEFAULTS = {
  recordDuels: true, recordTeam: true,
  sessionGap: 60,    // minutes without a game that end a session
  minGames: 20,      // smaller groups than this are not tested
  closeHp: 1500,     // a match is close when the winner had this much HP or less left
  showMoving: true,  // off: Moving games are still recorded, but nothing shows them
  autoBackup: false, // save a backup file every week
  theme: 'auto',
};
const RANGES = { sessionGap: [10, 600], minGames: [10, 200], closeHp: [100, 5000] };

export function cleanSettings(raw) {
  const out = { ...DEFAULTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of ['recordDuels', 'recordTeam', 'showMoving', 'autoBackup']) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  for (const [k, [lo, hi]] of Object.entries(RANGES)) if (Number.isFinite(raw[k])) out[k] = Math.min(hi, Math.max(lo, Math.round(raw[k])));
  if (['auto', 'light', 'dark'].includes(raw.theme)) out.theme = raw.theme;
  return out;
}
export const hiddenModes = (settings) => new Set(settings.showMoving ? [] : ['Moving']);
export async function getSettings() { return cleanSettings((await chrome.storage.local.get('settings')).settings); }
export async function saveSettings(change) {
  const settings = cleanSettings({ ...(await getSettings()), ...change });
  await chrome.storage.local.set({ settings });
  return settings;
}
