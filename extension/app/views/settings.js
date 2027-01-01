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
    card('', 'Backups', null, row('Automatic backup', 'Once a week, saves every game to a GeoLoggr folder in your downloads. One file a month, updated each week. Chrome asks for permission to save files.', h('label.switch', null, h('input', { type: 'checkbox', checked: s.autoBackup, 'aria-label': 'Automatic backup', onchange: async (e) => {
      // asked for here, straight from the click, because Chrome only allows it then
      const on = e.target.checked && await chrome.permissions.request({ permissions: ['downloads'] });
      if (e.target.checked && !on) { e.target.checked = false; toast('Chrome didn’t give permission, so automatic backup is still off'); return; }
      await chrome.storage.local.remove('backupFailed');           // so it tries again now, not tomorrow
      await set({ autoBackup: on });
      toast(on ? 'Automatic backup is on. The first one is being saved now.' : 'Automatic backup is off');
    } }))),
      s.autoBackup && app.backupFailed ? h('div.note.bad', { role: 'alert' }, `The automatic backup on ${when(app.backupFailed.at)} failed: ${app.backupFailed.reason}. It tries again a day later. Until then, use “Save a backup” on Import & export.`) : null,
      h('p.foot', null, app.lastBackup ? `Last backup: ${when(app.lastBackup.at)}, ${many(app.lastBackup.games, 'game')}.` : 'No backup yet.')),
    card('', 'Modes', null, row('Moving games', 'Off hides them everywhere: filters, stats, charts and lists. They’re still saved quietly in the background, so your rating stays right and you can bring them back.', toggle('showMoving', 'Show Moving games'))),
    card('', 'Delete everything', null, row('Delete all games', 'Settings stay. This can’t be undone, so save a backup first.', h('button.btn.danger', { disabled: !app.games.length, onclick: async () => {
      if (!(await confirmBox(`Delete all ${many(app.games.length, 'game')}?`, 'This can’t be undone.', 'Delete all games'))) return;
      await db.deleteEverything(); await chrome.storage.local.remove(['lastBackup', 'lastAuto']); await app.refresh(); toast('All games deleted');
    } }, 'Delete all games'))));
}
