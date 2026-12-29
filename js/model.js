// Wolf Picks model. Pure functions only: no network, no DOM, no Date.now().
// The browser, the daily GitHub Action and the backtest all import THIS file,
// so the numbers that get backtested are the numbers that get published.

export const MODEL_VERSION = '3.1.0';

/* ------------------------------------------------------------------ config */
// halfLife / ridge  how fast old games fade / how hard small samples shrink
// marginShare       fraction of an absent scorer's average taken off his team's margin
// totalShare        fraction taken off the game total (teammates absorb most of it)
// capMargin/capTotal most that absences on ONE team may move the margin / total
// qbMargin/qbTotal  NFL and college: starting QB out
// sdMargin/sdTotal  spread of real results around the prediction
// gapSmall/gapBig   distance from the market below which a pick is a coin flip /
//                   above which the model is probably missing something
// v2.1 (each passed the rule in docs/FACTORS.md; fitted on the early seasons,
// checked on later ones):
// b2b               NBA: second night of a back-to-back
// trade             NBA: share of a traded scorer's average that moves the margin
// injMargin/capInj  NFL: a non-QB regular missing every snap / most per team
// wx                NFL total: per mph of wind, and rain or snow. avgWind/avgWet are
//                   the average game, already inside the ratings
// Every number here was fitted on past seasons; see docs/BACKTEST.md.
export const LEAGUES = {
  nba: { name: 'NBA', halfLife: 45, ridge: 6, hfa: 2.2, marginShare: 0.12, totalShare: 0.06, capMargin: 6, capTotal: 3, keyPpg: 10, b2b: 1.7, trade: 0.08, capTrade: 3, sdMargin: 14.3, sdTotal: 19, gapSmall: 2, gapBig: 8 },
  nfl: { name: 'NFL', halfLife: 60, ridge: 4, hfa: 1.8, qbMargin: 5, qbTotal: 2, injMargin: 0.54, capInj: 3, wx: { wind: -0.28, wet: -5.2, avgWind: 6.3, avgWet: 0.06, maxWind: 25 }, sdMargin: 13, sdTotal: 13.6, gapSmall: 1.5, gapBig: 6 },
  cfb: { name: 'College', halfLife: 90, ridge: 2, hfa: 2.5, qbMargin: 4.8, qbTotal: 0, sdMargin: 16, sdTotal: 16.4, gapSmall: 2, gapBig: 9 },
};

// Status -> chance of playing.
// NFL: measured on 2015-2026 final injury reports against who really took a snap
//      (docs/FACTORS.md). Quarterbacks listed questionable play less often.
// NBA: still a GUESS. No past NBA injury reports were available to check it. The
//      daily job now logs each listing and whether he played; see the Record page.
const NONE = { out: 0, 'injured reserve': 0, suspension: 0, 'physically unable to perform': 0 };
export const AVAILABILITY = {
  nba: { ...NONE, doubtful: 0.25, questionable: 0.5, 'day-to-day': 0.5, probable: 0.9 },
  nfl: { ...NONE, doubtful: 0.01, questionable: 0.71, 'day-to-day': 0.71, probable: 0.98 },
  cfb: { ...NONE },                                  // quarterbacks listed out only; softer statuses were never tested
  nflQB: { ...NONE, doubtful: 0.01, questionable: 0.52, 'day-to-day': 0.52, probable: 0.98 },
};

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

/* ------------------------------------------------------- v2.1: other factors */
// NFL regulars other than the quarterback. snaps is data/nfl-snaps.json. A
// regular averaged 40%+ of the snaps over his last 8 appearances (2 minimum).
export function regulars(games, snaps, team, asOf, cfg) {
  if (!snaps?.games) return [];
  const mine = games.filter((g) => g.ms < asOf && snaps.games[g.id] && (g.h === team || g.a === team)), P = new Map(); let sw = 0;
  mine.forEach((g, gi) => {
    const w = Math.pow(0.5, (asOf - g.ms) / DAY / cfg.halfLife), b = snaps.games[g.id][g.h === team ? 0 : 1]; sw += w;
    for (let i = 0; i < b.length; i += 2) { let p = P.get(b[i]); if (!p) P.set(b[i], (p = { v: [], w: 0, last: 0 })); p.v.push(b[i + 1]); p.w += w; p.last = gi; }
  });
  const out = [];
  for (const [id, p] of P) {
    if (p.v.length < 2) continue;
    const l = p.v.slice(-8), snap = l.reduce((x, y) => x + y, 0) / l.length / 100;
    if (snap >= 0.4) out.push({ id, name: snaps.names?.[id] || 'Player ' + id, snap, share: p.w / sw, missed: mine.length - 1 - p.last, off: !!snaps.off?.[id] });
  }
  return out;
}
export function regularsAdjust(regs, avail, cfg) {
  const items = []; let v = 0;
  for (const r of regs) {
    const a = avail(r.id, r.name);
    if (!a && !r.off && r.missed >= 3) continue;      // long gone but not listed: don't guess
    const d = r.snap * ((a ? a.p : r.off ? 0 : 1) - r.share); v += d;
    if (Math.abs(d) >= 0.2) items.push({ name: r.name, status: a ? a.status : r.off ? 'Not on the active roster' : 'Back after missing games', share: r.share, d });
  }
  const m = cfg.injMargin * v;
  return { items: items.sort((x, y) => Math.abs(y.d) - Math.abs(x.d)), margin: clamp(m, -cfg.capInj, cfg.capInj), capped: Math.abs(m) > cfg.capInj };
}

// wx: {indoor} or {wind mph, wet 0|1}; null when the forecast is unknown.
export function weatherAdjust(wx, cfg) {
  if (!wx || !cfg.wx) return null;
  const c = cfg.wx, wind = wx.indoor ? 0 : Math.min(wx.wind, c.maxWind), wet = wx.indoor ? 0 : wx.wet;
  return { wind: c.wind * (wind - c.avgWind), wet: c.wet * (wet - c.avgWet) };
}

// Did this team play last night? extra = [{h, a, ms}] scheduled games that may
// not be in the results yet.
export function backToBack(games, team, ms, extra = []) {
  const near = (g) => (g.h === team || g.a === team) && g.ms < ms && ms - g.ms < 1.5 * DAY;
  for (let i = games.length - 1; i >= 0 && ms - games[i].ms < 3 * DAY; i--) if (near(games[i])) return true;
  return extra.some(near);
}

// Scorers who changed teams this season. The old team's rating still contains
// him; the new team's does not, and keyScorers() ignores him until game 5.
export function tradedScorers(games, teams, asOf, cfg, names = {}, avail = () => null) {
  const P = new Map(), T = new Map(teams.map((t) => [t, []]));
  for (const g of games) if (g.ms < asOf) {
    if (g.box) for (const k of [0, 1]) for (let i = 0, t = k ? g.a : g.h; i < g.box[k].length; i += 2) {
      let p = P.get(g.box[k][i]); if (!p) P.set(g.box[k][i], (p = { n: 0, pts: 0, last: null, by: {} }));
      p.n++; p.pts += g.box[k][i + 1]; p.last = t; (p.by[t] ||= []).push(g.ms);
    }
    for (const t of [g.h, g.a]) T.get(t)?.push(g.ms);
  }
  const W = (ms) => Math.pow(0.5, (asOf - ms) / DAY / cfg.halfLife), sum = (a) => a.reduce((x, m) => x + W(m), 0);
  return teams.map((t) => {
    const items = []; let pts = 0; const sw = sum(T.get(t)) || 1;
    for (const [id, p] of P) {
      const own = p.by[t]; if (!own || p.n < 5 || Object.keys(p.by).length < 2) continue;
      const ppg = p.pts / p.n, share = sum(own) / sw; if (ppg < cfg.keyPpg) continue;
      const a = avail(id, names[id]), d = p.last !== t ? -ppg * share : own.length < 5 ? ppg * ((a ? a.p : 1) - share) : 0;
      if (!d) continue; pts += d;
      if (Math.abs(d) >= 1) items.push({ name: names[id] || 'Player ' + id, status: p.last !== t ? 'Now on another team' : 'Just arrived', ppg, share, pts: d });
    }
    return { items: items.sort((x, y) => Math.abs(y.pts) - Math.abs(x.pts)), margin: clamp(cfg.trade * pts, -cfg.capTrade, cfg.capTrade) };
  });
}

/* -------------------------------------------------------------- prediction */
export function Phi(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + e) / 2 : (1 - e) / 2;
}

// game: {h, a, n, ms, wx?, extra?}. avail: injury lookup, see scorerAdjust.
// env: {snaps} for the NFL. lines lists every adjustment on its own:
// {key, side 'h'|'a'|null, margin (home minus away), total, items}. They add up
// exactly to the difference between base and the final numbers.
export function predict(league, games, ratings, game, avail, names, env = {}) {
  const cfg = LEAGUES[league], b = baseline(ratings, cfg, game.h, game.a, game.n), lines = [];
  const none = { items: [], margin: 0, total: 0 }; let H = none, A = none, scorers = null;
  const add = (key, side, m, t, items = [], more = {}) => lines.push({ key, side, margin: side === 'a' ? -m : m, total: t, items, ...more });
  if (league === 'nba') {
    scorers = [keyScorers(games, game.h, game.ms, cfg, names), keyScorers(games, game.a, game.ms, cfg, names)];
    H = scorerAdjust(scorers[0], avail, cfg); A = scorerAdjust(scorers[1], avail, cfg);
    add('scorers', 'a', A.margin, A.total, A.items, { capped: A.capped }); add('scorers', 'h', H.margin, H.total, H.items, { capped: H.capped });
    const rest = [backToBack(games, game.a, game.ms, game.extra), backToBack(games, game.h, game.ms, game.extra)];
    if (rest[0]) add('b2b', 'a', -cfg.b2b, 0); if (rest[1]) add('b2b', 'h', -cfg.b2b, 0);
    const [th, ta] = tradedScorers(games, [game.h, game.a], game.ms, cfg, names, avail);
    if (ta.margin) add('trade', 'a', ta.margin, 0, ta.items); if (th.margin) add('trade', 'h', th.margin, 0, th.items);
  } else if (league === 'nfl') {
    H = qbAdjust(mainQB(games, game.h, game.ms), avail, cfg); A = qbAdjust(mainQB(games, game.a, game.ms), avail, cfg);
    add('qb', 'a', A.margin, A.total, A.items); add('qb', 'h', H.margin, H.total, H.items);
    if (env.snaps) for (const [side, t] of [['a', game.a], ['h', game.h]]) {
      const x = regularsAdjust(regulars(games, env.snaps, t, game.ms, cfg), avail, cfg); add('regulars', side, x.margin, 0, x.items, { capped: x.capped });
    }
    const w = weatherAdjust(game.wx, cfg);
    if (w) { add('wind', null, 0, w.wind, [], { wx: game.wx }); add('wet', null, 0, w.wet, [], { wx: game.wx }); }
  }
  else if (league === 'cfb') {
    H = qbAdjust(mainQB(games, game.h, game.ms), avail, cfg); A = qbAdjust(mainQB(games, game.a, game.ms), avail, cfg);
    if (A.items.length) add('qb', 'a', A.margin, 0, A.items); if (H.items.length) add('qb', 'h', H.margin, 0, H.items);
  }
  const margin = lines.reduce((x, l) => x + l.margin, b.margin), total = lines.reduce((x, l) => x + l.total, b.total);
  return { margin, total, home: (total + margin) / 2, away: (total - margin) / 2, pHome: Phi(margin / cfg.sdMargin), base: b, adj: { home: H, away: A }, lines, scorers, thin: Math.min(b.nHome, b.nAway) < 5 };
}

/* ------------------------------------------------------------------- picks */
export const implied = (ml) => (ml == null || !isFinite(ml) || ml === 0 ? null : ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100));
export function noVig(home, away) { const h = implied(home), a = implied(away); return h == null || a == null ? null : h / (h + a); }

// Break-even at standard -110 spread/total prices. ESPN's feed here does not
// carry the actual spread/total odds, so -110 is an explicit assumption, and
// every verdict below is paper-only until live results prove otherwise.
export const BREAK_EVEN = 110 / 210;               // 52.38%

/* ---------------------------------------- the forecast starts from the line */
// The sportsbook has been closer than this model in all three leagues, so the
// published chance starts from the line and moves toward the model by a weight.
// The weight is relearned every hour from finished games (scripts/blend.mjs),
// starts at zero and has to be earned. No line: the model stands alone.
export const SD_LINE = { nba: 13.8, nfl: 12.8, cfb: 15.5 };
export function invPhi(p) { let lo = -6, hi = 6; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; Phi(m) < p ? (lo = m) : (hi = m); } return (lo + hi) / 2; }
export function forecast(league, m, line, blend) {
  const sd = SD_LINE[league], w = clamp(blend?.leagues?.[league]?.w || 0, 0, 0.4), nv = line ? noVig(line.hml, line.aml) : null;
  const book = nv ?? (line?.sp == null ? null : Phi(-line.sp / sd));
  if (book == null) return { margin: m.margin, total: line?.tot ?? m.total, p: m.pHome, book: null, w: 1 };
  const lm = line.sp == null ? invPhi(book) * sd : -line.sp, move = w * (m.margin - lm);
  return { margin: lm + move, total: line.tot ?? m.total, p: w ? Phi(invPhi(book) + move / sd) : book, book, w };
}

// line: {sp: home spread, tot, hml, aml}, any may be null.
// w is the call people see. s and t are the raw model's leans: they are locked and
// graded as a test, never shown as picks, because leans like these have won about
// half the time (docs/BACKTEST.md) and 52.4% is needed.
// NBA totals are not tracked: they did worse than a coin flip on past seasons.
// One lead is on trial: NFL Unders in bad weather.
export const badWeather = (wx) => !!wx && !wx.indoor && (wx.wind >= 15 || !!wx.wet);
export function makePicks(league, m, line, fc = forecast(league, m, line), wx = null) {
  const cfg = LEAGUES[league], out = {}, h = fc.p >= 0.5;
  out.w = { side: h ? 'h' : 'a', p: h ? fc.p : 1 - fc.p, mkt: fc.book };
  out.w.label = out.w.p < 0.55 ? 'Toss-up' : out.w.p < 0.68 ? 'Lean' : 'Favored';
  const lean = (gap, pos, neg) => (Math.abs(gap) < 0.05 ? null : { side: gap > 0 ? pos : neg, gap: Math.abs(gap), label: Math.abs(gap) < cfg.gapSmall ? 'Toss-up' : Math.abs(gap) >= cfg.gapBig ? 'Big gap' : 'Lean' });
  out.s = line?.sp == null ? null : lean(m.margin + line.sp, 'h', 'a');
  out.t = line?.tot == null || league === 'nba' ? null : lean(m.total - line.tot, 'o', 'u');
  if (out.t && league === 'nfl' && out.t.side === 'u' && badWeather(wx)) out.t.trial = 1;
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

// Mean with a 95% range.
export function meanCI(a) { const n = a.length; if (!n) return null; const m = a.reduce((x, y) => x + y, 0) / n, sd = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, n - 1)), e = 1.96 * sd / Math.sqrt(n); return { n, avg: m, lo: m - e, hi: m + e }; }
// Winners, Brier and calibration use the published forecast. The model on its own is
// scored next to it, on the same games, so it is clear whether the model adds anything.
export function summarize(picks) {
  const rec = () => ({ W: 0, L: 0, P: 0 }), out = { n: 0, w: rec(), s: rec(), t: rec(), trial: rec() }, B = { fc: [], model: [], book: [] };
  const cal = Array.from({ length: 5 }, () => ({ n: 0, p: 0, y: 0 })), clv = { s: [], t: [] }; let hitB = 0, hitM = 0, hitF = 0;
  for (const p of picks) {
    const g = gradePick(p); if (!g) continue;
    out.n++; for (const k of ['w', 's', 't']) if (g[k]) out[k][g[k]]++;
    if (p.trial && g.t) out.trial[g.t]++;
    // Closing-line value, in points: did the line move toward the lean after it was locked?
    if (p.close && p.pick.s && p.line.sp != null && p.close.sp != null) clv.s.push(p.pick.s === 'h' ? p.line.sp - p.close.sp : p.close.sp - p.line.sp);
    if (p.close && p.pick.t && p.line.tot != null && p.close.tot != null) clv.t.push(p.pick.t === 'o' ? p.close.tot - p.line.tot : p.line.tot - p.close.tot);
    if (g.w === 'P') continue;
    const y = p.res.hs > p.res.as ? 1 : 0, f = p.fc?.p ?? p.model.p, c = Math.max(f, 1 - f), b = cal[Math.min(4, Math.floor((c - 0.5) * 10))], ok = (q) => +((q >= 0.5) === (y === 1));
    b.n++; b.p += c; b.y += ok(f);
    if (p.line.ph != null) { B.fc.push((f - y) ** 2); B.model.push((p.model.p - y) ** 2); B.book.push((p.line.ph - y) ** 2); hitF += ok(f); hitM += ok(p.model.p); hitB += ok(p.line.ph); }
  }
  const n = B.fc.length, avg = (a) => a.reduce((x, y) => x + y, 0) / n;
  out.vs = n ? { n, fc: avg(B.fc), model: avg(B.model), book: avg(B.book), accFc: hitF / n, accModel: hitM / n, accBook: hitB / n, gapFc: meanCI(B.fc.map((x, i) => x - B.book[i])), gapModel: meanCI(B.model.map((x, i) => x - B.book[i])) } : null;
  const c = (a) => (a.length ? { ...meanCI(a), beat: a.filter((x) => x > 0).length / a.length } : null); out.clv = { s: c(clv.s), t: c(clv.t) };
  out.cal = cal.map((b, i) => ({ lo: 0.5 + i / 10, n: b.n, said: b.n ? b.p / b.n : null, hit: b.n ? b.y / b.n : null }));
  return out;
}

/* ------------------------------------------------------------ props record */
// p.props = [{id, n, x: projection, ln: line, p: chance of over, y: points scored | null, out: 1 if he did not play}]
// Only Yes (over) and No (under) calls count in the record. Toss-ups are kept
// apart. The projection is compared with the line on every graded player.
export function gradeProps(picks) {
  const rec = () => ({ W: 0, L: 0, P: 0 }), o = { all: rec(), over: rec(), under: rec(), toss: 0, out: 0, n: 0, missModel: null, missLine: null, rows: [], wait: [] }, M = [], B = [];
  for (const p of picks) for (const q of p.props || []) {
    if (q.ln == null || q.p == null) continue;
    const c = propLabel(q.p, 0).call, side = c === 'Toss-up' ? null : c === 'Yes' ? 'over' : 'under', row = { p, q, side, g: null };
    if (q.out) { o.out++; row.g = 'out'; o.rows.push(row); continue; }
    if (q.y == null) { o.wait.push(row); continue; }
    o.n++; M.push(Math.abs(q.x - q.y)); B.push(Math.abs(q.ln - q.y));
    if (side) { row.g = q.y === q.ln ? 'P' : (q.y > q.ln) === (side === 'over') ? 'W' : 'L'; o.all[row.g]++; o[side][row.g]++; } else o.toss++;
    o.rows.push(row);
  }
  if (o.n) { const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length; o.missModel = avg(M); o.missLine = avg(B); }
  return o;
}

/* ------------------------------------------- is each adjustment earning it? */
// Live check, one row per adjustment: over graded games where it moved the
// number, was the squared miss smaller with it than without it?
// p.f = [[key, margin, total], ...] saved when the pick was locked.
export const FACTOR_NAMES = { scorers: 'Scorers out or back', b2b: 'Back-to-back', trade: 'Traded scorers', qb: 'Starting quarterback', regulars: 'Other regulars out or back', wind: 'Wind', wet: 'Rain or snow' };
export const NEED = 100;                             // graded games before a verdict
export function gradeFactors(picks) {
  const F = {};
  for (const p of picks) {
    if (!p.res || !p.f) continue;
    const mar = p.res.hs - p.res.as, tot = p.res.hs + p.res.as, by = {};
    for (const [k, m, t] of p.f) { const x = (by[k] ||= [0, 0]); x[0] += m; x[1] += t; }
    for (const k in by) {
      const [m, t] = by[k]; if (Math.abs(m) < 0.05 && Math.abs(t) < 0.05) continue;
      const em = p.model.m - mar, et = p.model.t - tot;
      (F[p.l + ':' + k] ||= []).push((em - m) ** 2 - em ** 2 + (et - t) ** 2 - et ** 2);
    }
  }
  return Object.fromEntries(Object.entries(F).map(([k, d]) => {
    const n = d.length, mean = d.reduce((x, y) => x + y, 0) / n, sd = Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / Math.max(1, n - 1)), z = sd ? mean / (sd / Math.sqrt(n)) : 0;
    return [k, { n, z, helped: d.filter((x) => x > 0).length, label: n < NEED ? 'Unproven' : z >= 1.645 ? 'Holding up' : z <= -1.645 ? 'Hurting' : 'Unproven' }];
  }));
}
// Listed players: how often each status really played. p.inj = [[id, status, assumed, played 0|1|null], ...]
export function gradeStatuses(picks) {
  const S = {};
  for (const p of picks) for (const [, st, a, y] of p.inj || []) if (y != null) { const s = (S[p.l + ':' + st] ||= { n: 0, y: 0, a: 0 }); s.n++; s.y += y; s.a += a; }
  return Object.entries(S).map(([k, s]) => ({ league: k.split(':')[0], status: k.split(':')[1], n: s.n, played: s.y / s.n, assumed: s.a / s.n })).sort((x, y) => y.n - x.n);
}
