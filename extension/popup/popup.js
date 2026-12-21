import { allGames, getSettings, saveSettings } from '../core/db.js';
import { derive, summary } from '../core/stats.js';
import { FORMATS, localDate } from '../core/games.js';
import { h, int, many, delta, modeTag } from '../app/ui.js';

const open = async (view) => { await chrome.runtime.sendMessage({ type: 'open', view }); window.close(); };

async function render() {
  const [games, s, { skipped = [] }] = await Promise.all([allGames(), getSettings(), chrome.storage.local.get('skipped')]);
  if (s.theme !== 'auto') document.documentElement.dataset.theme = s.theme;
  const D = derive(games, s), all = [...D.games.keys()], today = localDate(new Date());
  const box = (format, f) => {
    const ix = all.filter((i) => D.team[i] === f), now = summary(D, ix.filter((i) => D.games[i].date === today));
    return h('div.box', null, h('div.soft', null, FORMATS[format]), h('div.value', null, ix.length ? int(D.after[ix[ix.length - 1]]) : '–'), h('div', null, now.n ? ['Today ', delta(now.net), `, ${now.w}–${now.l}`] : h('span.soft', null, 'None today')));
  };
  const toggle = (key, label) => h('label.switch', null, h('input', { type: 'checkbox', checked: s[key], onchange: (e) => saveSettings({ [key]: e.target.checked }) }), label);
  document.getElementById('pop').replaceChildren(...[
    skipped.length ? h('button.alert', { onclick: () => open('games') }, `${many(skipped.length, 'game')} not recorded. See why`) : null,
    h('div.two', null, box('duels', 0), box('team', 1)),
    games.length ? h('ul', null, all.slice(-5).reverse().map((i) => h('li', null, modeTag(D.games[i].mode), h('span.soft', null, D.games[i].map || FORMATS[D.games[i].format]), delta(D.change[i]))))
      : h('div.soft', null, 'Play a ranked game and it’s recorded automatically. Have older games? Open the dashboard to import them.'),
    h('button.btn.main', { onclick: () => open('') }, 'Open dashboard'),
    h('div.row', null, h('span.soft', null, 'Record'), toggle('recordDuels', 'Duels'), toggle('recordTeam', 'Team Duels')),
  ].filter(Boolean));
}
render();
