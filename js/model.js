// Wolf Picks model. Pure functions only: no network, no DOM, no Date.now().
// The browser, the daily GitHub Action and the backtest all import THIS file,
// so the numbers that get backtested are the numbers that get published.

export const MODEL_VERSION = '2.0.0';

/* ------------------------------------------------------------------ config */
// halfLife / ridge  how fast old games fade / how hard small samples shrink
// marginShare       fraction of an absent scorer's average taken off his team's margin
// totalShare        fraction taken off the game total (teammates absorb most of it)
// capMargin/capTotal most that absences on ONE team may move the margin / total
// qbMargin/qbTotal  NFL only: starting QB out
// sdMargin/sdTotal  spread of real results around the prediction
// gapSmall/gapBig   distance from the market below which a pick is a coin flip /
//                   above which the model is probably missing something
// Every number here was fitted on past seasons; see docs/BACKTEST.md.
export const LEAGUES = {
  nba: { name: 'NBA', halfLife: 45, ridge: 6, hfa: 2.2, marginShare: 0.12, totalShare: 0.06, capMargin: 6, capTotal: 3, keyPpg: 10, sdMargin: 14.3, sdTotal: 19, gapSmall: 2, gapBig: 8 },
  nfl: { name: 'NFL', halfLife: 60, ridge: 4, hfa: 1.8, qbMargin: 5, qbTotal: 2, sdMargin: 13, sdTotal: 13.6, gapSmall: 1.5, gapBig: 6 },
  cfb: { name: 'College', halfLife: 90, ridge: 2, hfa: 2.5, sdMargin: 16, sdTotal: 16.4, gapSmall: 2, gapBig: 9 },
};

// ESPN status -> assumed chance of playing. ASSUMPTION, not backtested: ESPN
// does not publish past injury reports, so these cannot be checked historically.
export const AVAILABILITY = { out: 0, 'injured reserve': 0, suspension: 0, doubtful: 0.25, questionable: 0.5, 'day-to-day': 0.5, probable: 0.9 };

const DAY = 86400000;
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/* ----------------------------------------------------------------- ratings */
// points = mu + off[team] + def[opponent] +/- hfa/2, solved by ridge
// regression (Gauss-Seidel). Opponent-adjusted, recency-weighted.
export function fitRatings(games, cfg, asOf) {
  const idx = new Map(), rows = [];
  const id = (t) => { if (!idx.has(t)) idx.set(t, idx.size); return idx.get(t); };
  let sw = 0, sp = 0;
  for (const g of games) {
    const age = (asOf - g.ms) / DAY;
    if (age <= 0) continue;                       // never look at the future
    const w = Math.pow(0.5, age / cfg.halfLife);
    rows.push([id(g.h), id(g.a), g.hs, g.as, w, g.n ? 0 : cfg.hfa / 2]);
    sw += 2 * w; sp += w * (g.hs + g.as);
  }
  const n = idx.size;
  const off = new Float64Array(n), def = new Float64Array(n), cnt = new Float64Array(n);
  if (!sw) return { mu: 0, off, def, cnt, idx };
  const mu = sp / sw;
  for (const r of rows) { cnt[r[0]]++; cnt[r[1]]++; }
  for (let it = 0; it < 25; it++) {
    const num = new Float64Array(n), den = new Float64Array(n).fill(cfg.ridge);
    for (const [h, a, hs, as, w, f] of rows) {
      num[h] += w * (hs - mu - f - def[a]); den[h] += w;
      num[a] += w * (as - mu + f - def[h]); den[a] += w;
    }
    for (let i = 0; i < n; i++) off[i] = num[i] / den[i];
    num.fill(0); den.fill(cfg.ridge);
    for (const [h, a, hs, as, w, f] of rows) {
      num[a] += w * (hs - mu - f - off[h]); den[a] += w;
      num[h] += w * (as - mu + f - off[a]); den[h] += w;
    }
    for (let i = 0; i < n; i++) def[i] = num[i] / den[i];
  }
  return { mu, off, def, cnt, idx };
}

export function baseline(r, cfg, h, a, neutral) {
  const H = r.idx.get(h), A = r.idx.get(a), f = neutral ? 0 : cfg.hfa / 2;
  const v = (arr, i) => (i === undefined ? 0 : arr[i]);
  const home = r.mu + v(r.off, H) + v(r.def, A) + f;
  const away = r.mu + v(r.off, A) + v(r.def, H) - f;
  return { home, away, margin: home - away, total: home + away, nHome: v(r.cnt, H), nAway: v(r.cnt, A) };
}

/* ---------------------------------------------------------- saved state */
// data/<league>.json -> plain game objects. Row: [id, minutes since epoch,
// home, away, home pts, away pts, neutral, home spread|null, total|null]
export function unpack(state) {
  return state.games.map((g, i) => ({
    id: g[0], ms: g[1] * 60000, h: g[2], a: g[3], hs: g[4], as: g[5], n: g[6], sp: g[7] ?? null, tot: g[8] ?? null,
    box: state.box?.[i] || null, qb: state.qb?.[i] || null,
  })).sort((x, y) => x.ms - y.ms);
}

/* ------------------------------------------------- who matters, who's out */
// Key scorers for a team as of a moment: average, how much of the team's
// recent past they were actually part of ("share"), and games missed in a row.
export function keyScorers(games, team, asOf, cfg, names = {}) {
  const mine = games.filter((g) => g.ms < asOf && g.box && (g.h === team || g.a === team));
  const latest = new Map();                       // a traded player belongs to his newest team
  for (const g of games) if (g.ms < asOf && g.box) for (const k of [0, 1]) for (let i = 0; i < g.box[k].length; i += 2) latest.set(g.box[k][i], k ? g.a : g.h);
  const P = new Map(); let sw = 0;
  mine.forEach((g, gi) => {
    const w = Math.pow(0.5, (asOf - g.ms) / DAY / cfg.halfLife); sw += w;
    const b = g.box[g.h === team ? 0 : 1];
    for (let i = 0; i < b.length; i += 2) {
      let p = P.get(b[i]); if (!p) P.set(b[i], (p = { pts: [], idx: [], w: 0 }));
      p.pts.push(b[i + 1]); p.idx.push(gi); p.w += w;
    }
  });
  const out = [];
  for (const [id, p] of P) {
    if (p.pts.length < 5 || latest.get(id) !== team) continue;
    const ppg = p.pts.reduce((x, y) => x + y, 0) / p.pts.length;
    if (ppg < cfg.keyPpg) continue;
    let rw = 0, rs = 0;
    p.pts.forEach((v, i) => { const w = Math.pow(0.5, (p.pts.length - 1 - i) / 10); rw += w; rs += w * v; });
    out.push({ id, name: names[id] || 'Player ' + id, ppg, recent: rs / rw, games: p.pts.length, share: p.w / sw, missed: mine.length - 1 - p.idx[p.idx.length - 1], last5: p.pts.slice(-5) });
  }
  return out.sort((x, y) => y.ppg - x.ppg);
}

// avail(id) -> {p, status} or null when the player is not on the injury report.
// Each scorer moves the number by  average x (chance he plays - share of the
// team's record he was part of). A star who has been out for weeks is already
// inside the team's rating, so docking him again would double count.
export function scorerAdjust(scorers, avail, cfg) {
  const items = []; let pts = 0;
  for (const s of scorers) {
    if (s.missed > 30) continue;
    const a = avail(s.id, s.name);
    if (!a && s.missed >= 3) continue;            // long gone but not listed: don't guess
    const d = s.ppg * ((a ? a.p : 1) - s.share);
    pts += d;
    if (a || d > 5) items.push({ name: s.name, status: a ? a.status : 'Back after missing games', ppg: s.ppg, share: s.share, pts: d });
  }
  return { items, margin: clamp(cfg.marginShare * pts, -cfg.capMargin, cfg.capMargin), total: clamp(cfg.totalShare * pts, -cfg.capTotal, cfg.capTotal), capped: Math.abs(cfg.marginShare * pts) > cfg.capMargin || Math.abs(cfg.totalShare * pts) > cfg.capTotal };
}

export const normName = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/ (jr|sr|ii|iii|iv)$/, '').trim();

// The quarterback who has started most of the team's games so far.
export function mainQB(games, team, asOf) {
  const c = {}; let n = 0;
  for (const g of games) if (g.ms < asOf && g.qb && (g.h === team || g.a === team)) { const q = g.qb[g.h === team ? 0 : 1]; if (q) { c[q] = (c[q] || 0) + 1; n++; } }
  const e = Object.entries(c).sort((x, y) => y[1] - x[1])[0];
  return e && n >= 3 ? { name: e[0], share: e[1] / n } : null;
}
export function qbAdjust(qb, avail, cfg) {
  const a = qb && qb.share >= 0.6 ? avail(null, qb.name) : null;
  if (!a) return { items: [], margin: 0, total: 0 };
  const k = (1 - a.p) * qb.share;
  return { items: [{ name: qb.name + ' (QB)', status: a.status, share: qb.share }], margin: -cfg.qbMargin * k, total: -cfg.qbTotal * k };
}

/* -------------------------------------------------------------- prediction */
export function Phi(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + e) / 2 : (1 - e) / 2;
}

// game: {h, a, n, ms}. avail: injury lookup, see scorerAdjust.
export function predict(league, games, ratings, game, avail, names) {
  const cfg = LEAGUES[league], b = baseline(ratings, cfg, game.h, game.a, game.n);
  let H = { items: [], margin: 0, total: 0 }, A = H, scorers = null;
  if (league === 'nba') {
    scorers = [keyScorers(games, game.h, game.ms, cfg, names), keyScorers(games, game.a, game.ms, cfg, names)];
    H = scorerAdjust(scorers[0], avail, cfg); A = scorerAdjust(scorers[1], avail, cfg);
  } else if (league === 'nfl') {
    H = qbAdjust(mainQB(games, game.h, game.ms), avail, cfg); A = qbAdjust(mainQB(games, game.a, game.ms), avail, cfg);
  }
  const margin = b.margin + H.margin - A.margin, total = b.total + H.total + A.total;
  return { margin, total, home: (total + margin) / 2, away: (total - margin) / 2, pHome: Phi(margin / cfg.sdMargin), base: b, adj: { home: H, away: A }, scorers, thin: Math.min(b.nHome, b.nAway) < 5 };
}

/* ------------------------------------------------------------------- picks */
export const implied = (ml) => (ml == null || !isFinite(ml) || ml === 0 ? null : ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100));
export function noVig(home, away) { const h = implied(home), a = implied(away); return h == null || a == null ? null : h / (h + a); }

// line: {sp: home spread, tot, hml, aml}, any may be null.
export function makePicks(league, m, line) {
  const cfg = LEAGUES[league], out = {};
  out.w = { side: m.margin >= 0 ? 'h' : 'a', p: m.margin >= 0 ? m.pHome : 1 - m.pHome, mkt: line ? noVig(line.hml, line.aml) : null };
  out.w.label = out.w.p < 0.55 ? 'Toss-up' : out.w.p < 0.68 ? 'Lean' : 'Favored';
  const gapPick = (gap, pos, neg) => (Math.abs(gap) < 0.05 ? null : { side: gap > 0 ? pos : neg, gap: Math.abs(gap), label: Math.abs(gap) < cfg.gapSmall ? 'Toss-up' : Math.abs(gap) >= cfg.gapBig ? 'Big gap' : 'Lean' });
  out.s = line?.sp == null ? null : gapPick(m.margin + line.sp, 'h', 'a');
  out.t = line?.tot == null ? null : gapPick(m.total - line.tot, 'o', 'u');
  return out;
}

/* ------------------------------------------------------------------- props */
// NBA points only. Calibrated on held-out seasons (docs/BACKTEST.md).
// extraOut: teammates' points missing tonight beyond what is normal for this team.
export function pointsProp(s, extraOut, line) {
  const base = 0.9 * s.recent + 0.1 * s.ppg;
  const boost = clamp(0.45 * extraOut * s.ppg / 115, -2, 3);
  const proj = base + boost, sd = 4.5 + 0.152 * proj;
  const pOver = line == null ? null : 1 - Phi((line - proj + 0.35) / sd);
  return { proj, base, boost, sd, lo: Math.max(0, proj - 1.28 * sd), hi: proj + 1.28 * sd, pOver, ...propLabel(pOver, s.games) };
}
export function propLabel(p, n) {
  if (p == null) return { call: null, label: 'No line' };
  const c = Math.max(p, 1 - p), call = p >= 0.5 ? 'Yes' : 'No';
  if (c < 0.56) return { call: 'Toss-up', label: 'No opinion' };
  return { call, label: n < 15 || c < 0.64 ? 'Low confidence' : 'Medium confidence' };   // "High" does not exist on purpose
}

/* ----------------------------------------------------------------- grading */
export function gradePick(p) {
  const r = p.res; if (!r) return null;
  const mar = r.hs - r.as, tot = r.hs + r.as, wl = (x) => (x === 0 ? 'P' : x > 0 ? 'W' : 'L');
  const o = { w: mar === 0 ? 'P' : wl(p.pick.w === 'h' ? mar : -mar), s: null, t: null };
  if (p.pick.s && p.line.sp != null) { const c = mar + p.line.sp; o.s = wl(p.pick.s === 'h' ? c : -c); }
  if (p.pick.t && p.line.tot != null) { const c = tot - p.line.tot; o.t = wl(p.pick.t === 'o' ? c : -c); }
  return o;
}
export function wilson(w, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = w / n, d = 1 + z * z / n, c = p + z * z / (2 * n), e = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [(c - e) / d, (c + e) / d];
}
export function sampleLabel(n) { return n < 30 ? 'Too few to judge' : n < 250 ? 'Early' : 'Usable sample'; }

export function summarize(picks) {
  const rec = () => ({ W: 0, L: 0, P: 0 }), out = { n: 0, w: rec(), s: rec(), t: rec(), over: 0, under: 0, totGap: 0, totGapN: 0 };
  const cal = Array.from({ length: 5 }, () => ({ n: 0, p: 0, y: 0 })); let br = 0, bn = 0, bm = 0, bmM = 0, mn = 0;
  for (const p of picks) {
    if (p.pick.t) { p.pick.t === 'o' ? out.over++ : out.under++; }
    if (p.line.tot != null) { out.totGap += p.model.t - p.line.tot; out.totGapN++; }
    const g = gradePick(p); if (!g) continue;
    out.n++; for (const k of ['w', 's', 't']) if (g[k]) out[k][g[k]]++;
    if (g.w === 'P') continue;
    const y = p.res.hs > p.res.as ? 1 : 0, ph = p.model.p; br += (ph - y) ** 2; bn++;
    if (p.line.ph != null) { bm += (p.line.ph - y) ** 2; bmM += (ph - y) ** 2; mn++; }
    const c = Math.max(ph, 1 - ph), hit = (ph >= 0.5) === (y === 1) ? 1 : 0, b = cal[Math.min(4, Math.floor((c - 0.5) * 10))];
    b.n++; b.p += c; b.y += hit;
  }
  out.brier = bn ? br / bn : null; out.brierN = bn;
  out.vsMarket = mn ? { n: mn, model: bmM / mn, market: bm / mn } : null;
  out.cal = cal.map((b, i) => ({ lo: 0.5 + i / 10, hi: 0.6 + i / 10, n: b.n, said: b.n ? b.p / b.n : null, hit: b.n ? b.y / b.n : null }));
  out.avgTotGap = out.totGapN ? out.totGap / out.totGapN : null;
  return out;
}
