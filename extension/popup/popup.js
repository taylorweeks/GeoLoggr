import { allGames, getSettings, hiddenModes, saveSettings } from '../core/db.js';
import { derive, ratingNow, select, summary } from '../core/stats.js';
import { FORMATS, localDate } from '../core/games.js';
import { h, int, many, delta, modeTag } from '../app/ui.js';

const open = async (view) => { await chrome.runtime.sendMessage({ type: 'open', view }); window.close(); };

async function render() {
  const [games, s, { skipped = [] }] = await Promise.all([allGames(), getSettings(), chrome.storage.local.get('skipped')]);
  if (s.theme !== 'auto') document.documentElement.dataset.theme = s.theme;
  const D = derive(games, s), hide = hiddenModes(s), last = [...D.games.keys()].filter((i) => !hide.has(D.games[i].mode)).slice(-5).reverse(), today = localDate(new Date());
  const box = (format) => {
    const ix = select(D, { format, hide }), now = summary(D, ix.filter((i) => D.games[i].date === today));
    return h('div.box', null, h('div.soft', null, FORMATS[format]), h('div.value', null, ix.length ? int(ratingNow(D, ix, hide)) : '–'), h('div', null, now.n ? ['Today ', delta(now.net), `, ${now.w}–${now.l}`] : h('span.soft', null, 'None today')));
  };
  const toggle = (key, label) => h('label.switch', null, h('input', { type: 'checkbox', checked: s[key], onchange: (e) => saveSettings({ [key]: e.target.checked }) }), label);
  document.getElementById('pop').replaceChildren(...[
    skipped.length ? h('button.alert', { onclick: () => open('games') }, `${many(skipped.length, 'game')} not recorded. See why`) : null,
    h('div.two', null, box('duels'), box('team')),
    last.length ? h('ul', null, last.map((i) => h('li', null, modeTag(D.games[i].mode), h('span.soft', null, D.games[i].map || FORMATS[D.games[i].format]), delta(D.change[i]))))
      : h('div.soft', null, 'Play a ranked game and it’s recorded automatically. Have older games? Open the dashboard to import them.'),
    h('button.btn.main', { onclick: () => open('') }, 'Open dashboard'),
    h('div.row', null, h('span.soft', null, 'Record'), toggle('recordDuels', 'Duels'), toggle('recordTeam', 'Team Duels')),
  ].filter(Boolean));
}
render();
