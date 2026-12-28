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

// Games decided round by round, the way duels are: 6,000 HP each, the lower score loses the difference times a multiplier.
// `lean(game, round, hp, last)` adds to your average margin in a round.
export function roundPlayer(seed, count, { skill = () => 1000, slope = 4, noise = 1900, lean = () => 0 } = {}) {
  const rnd = random(seed), normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()), games = [];
  let rating = skill(0);
  for (let g = 0; g < count; g++) {
    const opp = Math.round(rating + normal() * 90), hp = [6000, 6000], r = [], mode = rnd() < 0.5 ? 'NM' : 'NMPZ';
    while (hp[0] > 0 && hp[1] > 0 && r.length < 40) {
      const last = r[r.length - 1], mean = slope * (skill(g) - opp) + lean({ mode, g }, r.length + 1, hp, last);
      let d = Math.round(mean + noise * normal()) || 1;
      d = Math.max(-4900, Math.min(4900, d));
      const low = Math.floor(rnd() * (5000 - Math.abs(d))), mult = r.length < 4 ? 1 : 1 + (r.length - 3) * 0.5;
      hp[d > 0 ? 1 : 0] = Math.max(0, hp[d > 0 ? 1 : 0] - Math.round(Math.abs(d) * mult));
      r.push([d > 0 ? low + d : low, d > 0 ? low : low - d, hp[0], hp[1], mult, null]);
    }
    const e = expectedScore(rating, opp), change = hp[0] > 0 ? Math.max(1, Math.round(32 * (1 - e))) : -Math.max(1, Math.round(32 * e));
    rating += change;
    const day = Date.UTC(2025, 0, 1 + Math.floor(g / 7)), min = 1100 + (g % 7) * 12;
    games.push(game({ date: new Date(day).toISOString().slice(0, 10), time: `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`, mode, change, rating, opp, rounds: r.length, hp: hp[0], oppHp: hp[1], r }));
  }
  return games;
}
