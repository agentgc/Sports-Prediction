// Walk-forward backtest. Every prediction uses only games finished before that
// day. Run:  node scripts/backtest.mjs            (this season, from data/)
//            node scripts/backtest.mjs --write    (also refresh data/backtest.json "season")
//            node scripts/backtest.mjs --dir path (a folder of <league><year>.json files)
// It imports js/model.js, so it tests the exact code the site runs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEAGUES, MODEL_VERSION, unpack, fitRatings, predict, keyScorers, pointsProp, wilson } from '../js/model.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k) => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };
const DAY = 86400000, CUT = 9 * 3600000;           // a "day" turns over at 9:00 UTC (about 4am ET)
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r2 = (x, d = 2) => (x == null ? null : +x.toFixed(d));

export function walk(league, state, visit) {
  const cfg = LEAGUES[league], games = unpack(state), cnt = {}; let cur = null, R = null, hist = [];
  for (const g of games) {
    const cut = Math.floor((g.ms - CUT) / DAY) * DAY + CUT;
    if (cut !== cur) { cur = cut; hist = games.filter((x) => x.ms < cut); R = fitRatings(hist, cfg, cut); for (const k in cnt) delete cnt[k]; for (const x of hist) { cnt[x.h] = (cnt[x.h] || 0) + 1; cnt[x.a] = (cnt[x.a] || 0) + 1; } }
    if (Math.min(cnt[g.h] || 0, cnt[g.a] || 0) >= (league === 'nba' ? 10 : 4)) visit(g, hist, R, cut);
  }
}

export function availFor(g) {
  if (g.box) { const on = new Set([...g.box[0], ...g.box[1]].filter((x) => typeof x === 'string')); return (id) => (on.has(id) ? null : { p: 0, status: 'Out' }); }
  if (g.qb) return (_, name) => (g.qb.includes(name) ? null : { p: 0, status: 'Out' });
  return () => null;
}

// The v1 rule as described: every missing top scorer's average comes off his
// team in full, at most 10 points a team, and lands on margin AND total.
// v1's source was not available, so this is a reconstruction.
function v1Dock(scorers) { return Math.min(10, scorers.slice(0, 3).reduce((s, p) => s + p.ppg, 0)); }

// opt.prep(state) -> {env, avail(game), wx(game)}: extra history that the site
// repository does not carry (see research/replay.mjs). Without it, NFL games are
// tested on ratings and quarterbacks only.
export function test(league, states, opt = {}) {
  const cfg = LEAGUES[league], rows = [], props = [];
  for (const st of states) { const x = opt.prep?.(st) || {}; walk(league, st, (g, hist, R) => {
    const av = (x.avail || availFor)(g), m = predict(league, hist, R, { ...g, wx: x.wx?.(g) || null }, av, st.names, x.env);
    const row = { g, tot: g.hs + g.as, mar: g.hs - g.as, m, base: m.base };
    if (league === 'nba') {
      const out = m.scorers.map((L) => L.slice(0, 3).filter((p) => p.missed <= 30 && av(p.id))), d = out.map(v1Dock);
      row.v1 = { total: m.base.total - d[0] - d[1], margin: m.base.margin - d[0] + d[1] };
      row.half = { total: m.base.total - (d[0] + d[1]) / 2, margin: row.v1.margin };
      m.scorers.forEach((L, k) => {
        const ex = L.reduce((s, p) => s + (p.missed > 30 ? 0 : p.ppg * ((av(p.id) ? 0 : 1) - p.share)), 0);
        for (const p of L) if (p.games >= 10 && !av(p.id)) {
          const b = g.box[k], pts = b[b.indexOf(p.id) + 1], extra = Math.max(-30, Math.min(40, -(ex - p.ppg * (1 - p.share))));
          for (const ln of [9.5, 14.5, 19.5, 24.5, 29.5]) { const q = pointsProp(p, extra, ln).pOver; if (q > 0.05 && q < 0.95) props.push([q, pts > ln ? 1 : 0]); }
        }
      });
    }
    rows.push(row);
  }); }
  const score = (f) => { const e = rows.map((r) => { const x = f(r); return [x.total - r.tot, x.margin - r.mar]; }); return { totalBias: r2(mean(e.map((x) => x[0]))), totalMiss: r2(mean(e.map((x) => Math.abs(x[0])))), marginMiss: r2(mean(e.map((x) => Math.abs(x[1])))) }; };
  const out = { league, games: rows.length, model: score((r) => r.m), noAdjust: score((r) => r.base) };
  if (league === 'nba') { out.v1Rebuilt = score((r) => r.v1); out.halfDock = score((r) => r.half); }
  const dec = rows.filter((r) => r.mar !== 0);
  out.winner = { hit: r2(mean(dec.map((r) => +((r.m.margin > 0) === (r.mar > 0)))), 3), brier: r2(mean(dec.map((r) => (r.m.pHome - +(r.mar > 0)) ** 2)), 4), cal: [0, 1, 2, 3, 4].map((i) => { const q = dec.filter((r) => { const c = Math.max(r.m.pHome, 1 - r.m.pHome); return Math.min(4, Math.floor((c - 0.5) * 10)) === i; }); return { lo: 0.5 + i / 10, n: q.length, said: r2(mean(q.map((r) => Math.max(r.m.pHome, 1 - r.m.pHome))), 3), hit: r2(mean(q.map((r) => +((r.m.margin > 0) === (r.mar > 0)))), 3) }; }) };
  const L = rows.filter((r) => r.g.sp != null && r.g.tot != null);
  if (L.length > 50) {
    const rec = (gap, act, lo, hi) => { let w = 0, l = 0; for (const r of L) { const d = gap(r), a = act(r); if (Math.abs(d) < lo || Math.abs(d) >= hi || !a) continue; (d > 0) === (a > 0) ? w++ : l++; } const ci = wilson(w, w + l); return { w, l, pct: w + l ? r2(w / (w + l), 3) : null, ci: ci.map((x) => r2(x, 3)) }; };
    const gt = (r) => r.m.total - r.g.tot, gs = (r) => r.m.margin + r.g.sp, at = (r) => r.tot - r.g.tot, as = (r) => r.mar + r.g.sp;
    const tiers = [['all', 0, 99], ['small', 0, cfg.gapSmall], ['mid', cfg.gapSmall, cfg.gapBig], ['big', cfg.gapBig, 99]];
    const fav = L.filter((r) => r.g.sp !== 0 && r.mar !== 0);
    out.vsMarket = {
      games: L.length, marketTotalMiss: r2(mean(L.map((r) => Math.abs(at(r))))), marketMarginMiss: r2(mean(L.map((r) => Math.abs(as(r))))),
      modelTotalMiss: r2(mean(L.map((r) => Math.abs(r.m.total - r.tot)))), modelMarginMiss: r2(mean(L.map((r) => Math.abs(r.m.margin - r.mar)))),
      modelWinner: r2(mean(fav.map((r) => +((r.m.margin > 0) === (r.mar > 0)))), 3), marketWinner: r2(mean(fav.map((r) => +((r.g.sp < 0) === (r.mar > 0)))), 3),
      total: Object.fromEntries(tiers.map(([k, a, b]) => [k, rec(gt, at, a, b)])), spread: Object.fromEntries(tiers.map(([k, a, b]) => [k, rec(gs, as, a, b)])), avgTotalGap: r2(mean(L.map(gt))),
    };
  }
  if (props.length) out.props = { n: props.length, brier: r2(mean(props.map(([q, y]) => (q - y) ** 2)), 4), cal: Array.from({ length: 10 }, (_, i) => { const q = props.filter(([p]) => Math.min(9, Math.floor(p * 10)) === i); return { lo: i / 10, n: q.length, said: r2(mean(q.map((x) => x[0])), 3), hit: r2(mean(q.map((x) => x[1])), 3) }; }).filter((b) => b.n) };
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = arg('--dir') || path.join(ROOT, 'data'), seasons = arg('--seasons')?.split(','), res = {};
  for (const l of ['nba', 'nfl', 'cfb']) {
    const files = arg('--dir') ? fs.readdirSync(dir).filter((f) => f.startsWith(l) && (!seasons || seasons.some((s) => f.includes(s)))) : [l + '.json'];
    if (files.length) res[l] = test(l, files.sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))));
  }
  console.log(JSON.stringify(res, null, process.argv.includes('--compact') ? 0 : 2));
  if (process.argv.includes('--write')) {
    const p = path.join(ROOT, 'data/backtest.json'), j = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
    j.season = { version: MODEL_VERSION, ran: new Date().toISOString().slice(0, 10), ...res }; fs.writeFileSync(p, JSON.stringify(j)); console.error('wrote ' + p);
  }
}
