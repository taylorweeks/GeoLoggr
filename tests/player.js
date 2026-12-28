// Simulated players for the tests.
import { expectedScore } from '../extension/core/stats.js';
import { cleanGame } from '../extension/core/games.js';

const game = (o) => { const r = cleanGame({ format: 'duels', mode: 'NM', change: 10, ...o }); if (!r.ok) throw new Error(r.error); return r.game; };
export const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// A made-up player whose ELO behaves like ELO. `edge(game)` shifts the chance of winning; `mood` varies it by session.
// With `skill` (a number, or a function of the game number), results follow that true strength, so the rating settles around it; without, they follow the current rating.
export function player(seed, sessions, { edge = () => 0, mood = 0, noOpp = false, skill = null } = {}) {
  const rnd = random(seed), games = [];
  let rating = 1000;
  const modes = ['NM', 'NMPZ', 'Turbo'], maps = ['A Community World', 'Europe', 'USA', 'Asia'];
  let day = Date.UTC(2025, 0, 1);
  for (let s = 0; s < sessions; s++) {
    day += (rnd() < 0.7 ? 1 : 1 + Math.floor(rnd() * 9)) * 86400000;
    let minute = 540 + Math.floor(rnd() * 700);
    const m = (rnd() - 0.5) * 2 * mood;
    for (let k = 1 + Math.floor(rnd() * 14); k > 0 && minute < 1430; k--, minute += 6 + Math.floor(rnd() * 8)) {
      const opp = Math.round(rating + (rnd() - 0.5) * 200);
      const g = { date: new Date(day).toISOString().slice(0, 10), time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
                  mode: modes[Math.floor(rnd() * 3)], map: maps[Math.floor(rnd() * 4)], opp: noOpp ? null : opp, rounds: 4 + Math.floor(rnd() * 8) };
      const e = expectedScore(rating, opp);
      const win = rnd() < (skill ? expectedScore(typeof skill === 'function' ? skill(games.length) : skill, opp) : e) + m + edge(g);
      g.change = Math.round(win ? Math.max(1, 25 * (1 - e)) : -Math.max(1, 25 * e));
      rating += g.change; g.rating = rating;
      g.hp = win ? 1 + Math.floor(rnd() * 5000) : 0; g.oppHp = win ? 0 : 1 + Math.floor(rnd() * 5000);
      games.push(game(g));
    }
  }
  return games;
}
