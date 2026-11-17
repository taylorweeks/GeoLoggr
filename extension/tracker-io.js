// Shared by the tracker page and the background service worker: the remembered file handle, and writing waiting games.
/* global appendGamesToTracker, JSZip */
const TrackerIO = (() => {
  const store = chrome.storage.local;
  const RECENT = 30;

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('gg-excel', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function get(key) {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction('kv').objectStore('kv').get(key); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
  }
  async function set(key, val) {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite').objectStore('kv').put(val, key); t.onsuccess = () => res(); t.onerror = () => rej(t.error); });
  }

  function friendly(e) {
    const n = e && e.name;
    if (n === 'NotFoundError') return { state: 'error', message: 'Tracker file not found (moved or renamed?). Choose it again on the tracker page.' };
    if (n === 'NoModificationAllowedError' || n === 'InvalidStateError' || n === 'NotReadableError' || n === 'AbortError') {
      return { state: 'locked', message: 'The tracker is open in Excel. Games are kept and saved as soon as you close it.' };
    }
    return { state: 'error', message: 'Could not save: ' + ((e && e.message) || String(e)) + '. Retrying.' };
  }

  // Writes every waiting game. Returns the save state, which is also stored for the popup, page and badge.
  async function flush() {
    const { pending = [] } = await store.get('pending');
    let handle = null;
    try { handle = await get('handle'); } catch (_) { handle = null; }
    let state;
    if (!handle) state = { state: 'noFile', message: 'Choose your tracker file on the tracker page.' };
    else if (!pending.length) state = null;
    else if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      state = { state: 'needsPermission', message: 'Chrome needs your OK to edit the tracker again. Open the tracker page and click Allow saving.' };
    } else {
      try {
        const file = await handle.getFile();
        const games = pending.map((g) => ({ format: g.format || 'Team Duels', date: g.date, time: g.time, mode: g.mode, change: g.change,
                                            link: g.link, oppRating: g.oppRating, rating: g.rating, map: g.map,
                                            rounds: g.rounds, myHP: g.myHP, oppHP: g.oppHP }));
        const res = await appendGamesToTracker(await file.arrayBuffer(), games, JSZip);
        if (res.buffer) {
          const w = await handle.createWritable();
          await w.write(res.buffer);
          await w.close();
        }
        const done = pending.map((g, i) => ({ g, r: res.results[i] })).filter((x) => x.r && x.r.number);
        const failed = pending.map((g, i) => ({ g, r: res.results[i] })).filter((x) => !x.r || !x.r.number);
        const st = await store.get(['pending', 'recentLog', 'written', 'loggedIds', 'trackerGames', 'trackerDuels']);
        const ids = new Set(done.map((x) => x.g.gameId || x.g.key));
        const written = st.written || {};
        const recentLog = st.recentLog || [];
        let lastTeam = null, lastDuel = null, label = null;
        done.forEach(({ g, r }) => {
          const duel = r.table === 'Duels Log';
          label = duel ? `duel #${r.number}` : `team duel #${r.number}`;
          written[g.gameId || g.key] = label;
          recentLog.push({ ...g, number: r.number, savedAt: Date.now() });
          if (duel) lastDuel = r.number; else lastTeam = r.number;
        });
        await store.set({
          pending: (st.pending || []).filter((g) => !ids.has(g.gameId || g.key)),
          recentLog: recentLog.slice(-RECENT),
          written: Object.fromEntries(Object.entries(written).slice(-200)),
          loggedIds: (st.loggedIds || []).concat(done.map((x) => x.g.gameId).filter(Boolean)).slice(-2000),
          trackerGames: lastTeam || st.trackerGames, trackerDuels: lastDuel || st.trackerDuels,
        });
        state = failed.length ? { state: 'error', message: (failed[0].r && failed[0].r.error) || 'Some games could not be added.' }
                              : { state: 'ok', message: `Saved ${label}.`, label };
      } catch (e) {
        state = friendly(e);
      }
    }
    if (state) await store.set({ saveState: { ...state, at: Date.now() } });
    return state;
  }

  return { get, set, flush };
})();
