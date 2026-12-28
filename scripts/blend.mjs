// How much should the forecast listen to the model instead of the sportsbook?
// Relearned every hour from this season's finished games, in order, using only
// earlier games each time. The weight is pulled hard toward 0 (trust the line)
// and only grows if the model keeps adding something.
// The replay knows who really played, which flatters the model, not the line.
import { predict, Phi, clamp, SD_LINE } from '../js/model.js';
import { walk, availFor } from './backtest.mjs';
const PRIOR = 0.1;                                   // typical size of a weight before seeing any games

export function learnBlend(league, state) {
  const R = [], sd = SD_LINE[league]; if (!state) return null;
  walk(league, state, (g, hist, r, cut) => { if (g.sp == null) return; const m = predict(league, hist, r, { ...g, wx: null }, availFor(g), state.names, {}); R.push({ cut, x: m.margin + g.sp, y: g.hs - g.as + g.sp, sp: g.sp, mar: g.hs - g.as, pm: m.pHome }); });
  let xy = 0, xx = 0, day = null, w = 0, wait = []; const fit = () => clamp(xy / (xx + (sd / PRIOR) ** 2), 0, 0.4), S = { n: 0, line: 0, model: 0, forecast: 0, hitLine: 0, hitModel: 0, hitForecast: 0 };
  for (const r of R) {
    if (r.cut !== day) { for (const q of wait) { xy += q.x * q.y; xx += q.x * q.x; } wait = []; day = r.cut; w = fit(); }
    wait.push(r); if (!r.mar) continue; const y = +(r.mar > 0); S.n++;
    for (const [k, p] of [['line', Phi(-r.sp / sd)], ['model', r.pm], ['forecast', Phi((-r.sp + w * r.x) / sd)]]) { S[k] += (p - y) ** 2; S['hit' + k[0].toUpperCase() + k.slice(1)] += +((p >= 0.5) === (y === 1)); }
  }
  for (const q of wait) { xy += q.x * q.y; xx += q.x * q.x; }
  if (S.n) for (const k in S) if (k !== 'n') S[k] = +(S[k] / S.n).toFixed(4);
  return { w: +fit().toFixed(3), ...S };
}
