// The form to add or change a game.
import * as db from '../core/db.js';
import { FORMATS, MAX_CHANGE, cleanGame, newId, sortKey, localDate } from '../core/games.js';
import { h, int, delta, day, table, row, left, toast } from './ui.js';

// gap: where a missing game belongs, to fill in what is already known about it
export function editGame(app, game, gap = null) {
  const known = gap
    ? { format: gap.b.format, date: gap.b.date, change: Math.abs(gap.moved) <= MAX_CHANGE ? gap.moved : null, rating: gap.to }
    : { format: app.filter.format, date: localDate(new Date()) };
  const g = game || { mode: app.modes[0], ...known };
  const input = (name, label, type, props) => h('label', null, label, h('input', { name, type, value: g[name] ?? '', ...props }));
  const pick = (name, label, options) => h('label', null, label, h('select', { name }, options.map(([v, t]) => h('option', { value: v, selected: g[name] === v }, t))));
  const error = h('div.note.bad', { hidden: true, role: 'alert' });
  const form = h('form', { method: 'dialog', onsubmit: save }, h('h2', null, game ? 'Edit game' : 'Add a game'),
    !game && !gap ? linkBox() : null, gap ? h('p.soft', null, `Played between ${day(gap.a.date)} and ${day(gap.b.date)}. Set the mode, and the date if you know it. If more than one game is missing, enter the last one’s own numbers.`) : null, h('div.fields', null,
    pick('format', 'Type', Object.entries(FORMATS)), pick('mode', 'Mode', app.modes.map((m) => [m, m])), input('date', 'Date', 'date', { required: true }), input('time', 'Time', 'time'),
    input('change', 'ELO change (minus for a loss)', 'number', { required: true, min: -MAX_CHANGE, max: MAX_CHANGE }), input('rating', 'Rating after', 'number', { min: 1, max: 5000 }), input('opp', 'Opponent rating', 'number', { min: 1, max: 5000 }),
    input('map', 'Map', 'text', { maxlength: 80 }), input('rounds', 'Rounds', 'number', { min: 1, max: 50 }), input('hp', 'Your HP left', 'number', { min: 0 }), input('oppHp', 'Opponent HP left', 'number', { min: 0 })), game && game.r ? roundList(game.r) : null, error,
    h('div.row.between', null, h('div', null, game ? h('button.btn.danger', { type: 'button', onclick: remove }, 'Delete game') : null), h('div.row', null, h('button.btn', { type: 'button', onclick: () => box.close() }, 'Cancel'), h('button.btn.main', null, 'Save'))));
  const box = h('dialog', { onclose: () => box.remove() }, form);
  document.body.append(box);
  box.showModal();

  // the quick way: GeoGuessr's own data for the game behind a link
  function linkBox() {
    const field = h('input', { type: 'text', placeholder: 'https://www.geoguessr.com/team-duels/…/summary', 'aria-label': 'GeoGuessr link', style: { flex: 1, 'min-width': '220px' }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); fetchIt(); } } });
    const button = h('button.btn.main', { type: 'button', onclick: fetchIt }, 'Get game');
    async function fetchIt() {
      const m = /(team-duels|duels)\/([A-Za-z0-9-]{6,64})/.exec(field.value);
      error.hidden = !!m;
      if (!m) { error.textContent = 'Paste the link of a duel or team duel, from the address bar of its summary page.'; return; }
      button.disabled = true; button.textContent = 'Reading…';
      const res = await chrome.runtime.sendMessage({ type: 'retry', id: m[2], format: m[1] === 'team-duels' ? 'team' : 'duels' }).catch(() => null);
      button.disabled = false; button.textContent = 'Get game';
      if (res && ['recorded', 'have', 'opened'].includes(res.status)) {
        box.close(); await app.refresh();
        toast(res.status === 'recorded' ? `Recorded ${res.label}: ${res.detail}` : res.status === 'have' ? 'This game was already saved.' : 'Reading it from its summary page. The result shows there in a few seconds.');
      } else { error.textContent = `Couldn’t read this game${res && res.reason ? ': ' + res.reason : ''}.`; error.hidden = false; }
    }
    return h('div', { style: { margin: '12px 0 4px' } }, h('p.soft', null, 'Paste its GeoGuessr link and everything is filled in for you, or type the details below.'), h('div.row', null, field, button));
  }

  // Where the game goes among the others of its day.
  function placeInTime(date, time) {
    if (gap && !time && date === gap.b.date) {          // right before the game that showed it was missing
      return gap.a.date === date ? (gap.a.t + gap.b.t) / 2 : Math.max(sortKey(date, null), gap.b.t - 1);
    }
    if (game && date === game.date && time === game.time) return game.t;
    return sortKey(date, time, game ? game.t % 60000 : 59000);
  }

  async function save(e) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    const res = cleanGame({ id: newId(), src: 'manual', ...game, ...v, t: placeInTime(v.date, v.time || null) });
    if (!res.ok) { error.textContent = `Can’t save: ${res.error}.`; error.hidden = false; return; }
    try {
      await db.putGame(res.game);
      if (gap && res.game.t === gap.b.t) await db.putGame({ ...gap.b, t: gap.b.t + 0.5 });   // that one was the very first of its day: make room
    } catch (x) { error.textContent = `Can’t save: ${x.message}`; error.hidden = false; return; }
    box.close(); await app.refresh(); toast(game ? 'Game updated' : 'Game added');
  }
  async function remove() {
    await db.deleteGame(game.id);
    box.close(); await app.refresh();
    toast('Game deleted', 'Undo', async () => { await db.putGame(game); app.refresh(); });
  }
}

const roundList = (rounds) => h('details', null, h('summary', null, `Round by round (${rounds.length})`), table([left('Round'), 'You', 'Opponent', 'Margin', 'HP after'], rounds.map(([mine, theirs, hp, opp], k) => row(String(k + 1), int(mine), int(theirs), delta(mine - theirs), hp === null || opp === null ? '–' : `${int(hp)} – ${int(opp)}`))));
