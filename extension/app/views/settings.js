// Settings.
import * as db from '../../core/db.js';
import { h, many, when, card, toast, confirmBox } from '../ui.js';

export function settings(app) {
  const s = app.settings;
  const set = async (change) => { await db.saveSettings(change); await app.refresh(); };
  const row = (title, text, control) => h('div.setting', null, h('div', null, h('strong', null, title), h('div.soft', null, text)), control);
  const toggle = (key, label) => h('label.switch', null, h('input', { type: 'checkbox', checked: s[key], 'aria-label': label, onchange: (e) => set({ [key]: e.target.checked }) }));
  const number = (key, label, min, max) => h('input', { type: 'number', value: s[key], min, max, 'aria-label': label, onchange: (e) => set({ [key]: e.target.valueAsNumber }) });
  return h('div.grid', null,
    card('', 'Recording', null, row('Duels', 'Record ranked duels', toggle('recordDuels', 'Record duels')), row('Team Duels', 'Record ranked team duels', toggle('recordTeam', 'Record team duels')),
      h('p.foot', null, app.lastSeen ? `Last activity, ${when(app.lastSeen.at)}: ${app.lastSeen.text}` : 'No activity from a GeoGuessr tab yet. Open geoguessr.com, or refresh it if it was already open.')),
    card('', 'Statistics', null,
      row('A session ends after', 'Minutes without a game', number('sessionGap', 'Minutes', 10, 600)),
      row('Smallest group to judge', 'Groups with fewer games say “Too few games”', number('minGames', 'Games', 10, 200)),
      row('Close match', 'The winner had this much HP or less', number('closeHp', 'HP', 100, 5000))),
    card('', 'Appearance', null, row('Moving games', 'Off hides them everywhere: filters, stats, charts and lists. They’re still saved quietly in the background, so your rating stays right and you can bring them back.', toggle('showMoving', 'Show Moving games')),
      row('Theme', 'Automatic follows your computer', h('select', { 'aria-label': 'Theme', onchange: (e) => set({ theme: e.target.value }) }, [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v, selected: s.theme === v }, t))))),
    card('', 'Delete everything', null, row('Delete all games', 'Settings stay. This can’t be undone, so save a backup first.', h('button.btn.danger', { disabled: !app.games.length, onclick: async () => {
      if (!(await confirmBox(`Delete all ${many(app.games.length, 'game')}?`, 'This can’t be undone.', 'Delete all games'))) return;
      await db.deleteEverything(); await chrome.storage.local.remove('lastBackup'); await app.refresh(); toast('All games deleted');
    } }, 'Delete all games'))));
}
