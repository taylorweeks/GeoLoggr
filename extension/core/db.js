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
  channel?.postMessage('games');
  return out;
}

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('geologgr');
export const onChange = (fn) => channel?.addEventListener('message', fn);

const read = async (store) => (await open()).transaction(store).objectStore(store);
export const allGames = async () => result((await read('games')).getAll());
export const getGame = async (id) => result((await read('games')).get(id));
export const allBatches = async () => result((await read('batches')).getAll());

// oldId: the game it takes the place of, when that one was saved without GeoGuessr's own id
export const putGame = (game, oldId = game.id) => write(['games'], (tx) => {
  const s = tx.objectStore('games');
  if (oldId !== game.id) s.delete(oldId);
  s.put(game);
});
// Changes a game as it is at that moment. fn(game) → the new version, or null to leave it alone.
export const updateGame = (id, fn) => write(['games'], async (tx) => {
  const s = tx.objectStore('games'), now = await result(s.get(id)), next = now && fn(now);
  if (next) s.put(next);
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
