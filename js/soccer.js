// Soccer. Pure functions only, shared by the site and the hourly job.
// Games end three ways (home, draw, away), so this does not use js/model.js's
// two-way forecast. The chances are the sportsbook's prices with its cut taken
// out. Our own goals model was tested on 14,696 games and made them worse in
// every league, so it is left out (docs/BACKTEST.md, scripts/soccer-backtest.py).
import { implied } from './model.js';

export const SOCCER = { 'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ger.1': 'Bundesliga', 'ita.1': 'Serie A', 'fra.1': 'Ligue 1', 'usa.1': 'MLS' };

// line: {h, d, a, tot, o, u}, American odds. null when any result has no price.
export function soccerCall(line) {
  const q = [implied(line?.h), implied(line?.d), implied(line?.a)]; if (q.some((x) => x == null)) return null;
  const s = q[0] + q[1] + q[2], p = q.map((x) => x / s), i = p.indexOf(Math.max(...p));
  const o = implied(line.o), u = implied(line.u), over = line.tot == null || o == null || u == null ? null : o / (o + u);
  return { p, side: 'hda'[i], top: p[i], over, ou: over == null || Math.abs(over - 0.5) < 0.005 ? null : over > 0.5 ? 'o' : 'u' };
}

// p = {pick: {w: 'h'|'d'|'a', t: 'o'|'u'|null}, p: [h, d, a], line, res: {hs, as}}
export function gradeSoccer(p) {
  const r = p.res; if (!r) return null;
  const y = r.hs > r.as ? 'h' : r.hs === r.as ? 'd' : 'a', g = r.hs + r.as;
  return { y, w: p.pick.w === y ? 'W' : 'L', t: !p.pick.t ? null : g === p.line.tot ? 'P' : (g > p.line.tot) === (p.pick.t === 'o') ? 'W' : 'L' };
}
export const BINS = [[0.33, 0.45], [0.45, 0.55], [0.55, 0.65], [0.65, 0.75], [0.75, 1.01]];
export function summarizeSoccer(picks) {
  const rec = () => ({ W: 0, L: 0, P: 0 }), o = { n: 0, w: rec(), t: rec(), draws: 0, brier: null, by: {}, cal: BINS.map(([lo, hi]) => ({ lo, hi: Math.min(1, hi), n: 0, said: 0, hit: 0 })) }; let B = 0;
  for (const p of picks) {
    const g = gradeSoccer(p); if (!g) continue;
    o.n++; o.w[g.w]++; (o.by[p.lg] ||= rec())[g.w]++; if (g.t) o.t[g.t]++; if (g.y === 'd') o.draws++;
    p.p.forEach((q, i) => { B += (q - +('hda'[i] === g.y)) ** 2; });
    const top = Math.max(...p.p), b = o.cal[BINS.findIndex(([lo, hi]) => top >= lo && top < hi)]; b.n++; b.said += top; b.hit += +(g.w === 'W');
  }
  if (o.n) o.brier = B / o.n;
  for (const b of o.cal) if (b.n) { b.said /= b.n; b.hit /= b.n; }
  return o;
}
