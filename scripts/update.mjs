// Hourly job (GitHub Action). Reads ESPN's public feeds, NFL snap counts from
// nflverse and forecasts from Open-Meteo. No keys.
//  1. add finished games to data/<league>.json
//  2. publish picks for games starting in the next 30 hours; once a game has
//     started its pick is frozen and never edited again
//  3. relearn how much the forecast should trust the model over the line
//  4. grade finished games and store ESPN's closing line next to the pick
// Every change is a git commit, so the public record can be audited.
// Run:  node scripts/update.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEAGUES, MODEL_VERSION, unpack, fitRatings, predict, makePicks, forecast, pointsProp, regulars } from '../js/model.js';
import * as espn from '../js/espn.js';
import { availability, extraMissing } from '../js/inputs.js';
import { forecasts } from '../js/weather.js';
import { fetchSnaps } from './nflverse.mjs';
import { learnBlend } from './blend.mjs';
import { SOCCER, soccerCall } from '../js/soccer.js';

const DATA = process.env.WOLF_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '../data');
const DRY = process.argv.includes('--dry'), DAY = 86400000, NOW = process.env.WOLF_NOW ? Date.parse(process.env.WOLF_NOW) : Date.now();
const read = (f, d) => { const p = path.join(DATA, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d; };
const write = (f, o) => { if (!DRY) fs.writeFileSync(path.join(DATA, f), JSON.stringify(o)); };
const warn = (...a) => { console.warn('WARN', ...a); problems++; }; let problems = 0;
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100, r3 = (x) => Math.round(x * 1000) / 1000;

async function pool(items, n, fn) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }

// ESPN season year: NBA 2026-27 is 2027, football 2026 is 2026.
const seasonOf = (l, ms) => { const d = new Date(ms), y = d.getUTCFullYear(), m = d.getUTCMonth(); return l === 'nba' ? (m >= 8 ? y + 1 : y) : m >= 6 ? y : y - 1; };

async function ingest(l) {
  let st = read(l + '.json', null);
  if (!st || st.season !== seasonOf(l, NOW)) st = { league: l, season: seasonOf(l, NOW), source: 'ESPN public feeds', through: Math.round((l === 'nba' ? Date.UTC(seasonOf(l, NOW) - 1, 9, 15) : Date.UTC(seasonOf(l, NOW), 7, 20)) / 60000), games: [], ...(l === 'nba' ? { box: [], names: {} } : { qb: [] }) };
  const have = new Map(st.games.map((g, i) => [g[0], i])), finals = [];
  // Re-read the last 3 days too, in case a result came in late.
  for (let t = st.through * 60000 - 3 * DAY; t < NOW; t += 7 * DAY) {
    const evs = await espn.scoreboard(l, espn.ymd(new Date(t)) + '-' + espn.ymd(new Date(Math.min(t + 6 * DAY, NOW))));
    finals.push(...evs.filter((e) => e.done && !e.off && e.home.score != null && (e.type === 2 || e.type === 3)));
  }
  const fresh = [...new Map(finals.map((e) => [e.id, e])).values()].filter((e) => !have.has(e.id)), got = [];
  await pool(fresh, 4, async (e) => {
    let box = null, qb = null, ln = null;
    try { const s = await espn.summary(l, e.id); if (l === 'nba') box = espn.parseBox(s, e.home.id, st.names); else qb = espn.parseQB(s, e.home.id); } catch (x) { warn(l, 'box score', e.id, x.message); }
    try { ln = await espn.closingOdds(l, e.id); } catch { /* many college games have no line */ }
    got.push([[e.id, Math.round(e.ms / 60000), e.home.id, e.away.id, e.home.score, e.away.score, e.n, ln?.sp ?? null, ln?.tot ?? null], box, qb]);
  });
  got.sort((a, b) => a[0][1] - b[0][1]);
  for (const [g, box, qb] of got) { st.games.push(g); st.box?.push(box); st.qb?.push(qb); }
  // A box score that failed last time gets another try for three days, so props still get graded.
  if (l === 'nba') await pool(st.games.map((g, i) => [g, i]).filter(([g, i]) => !st.box[i] && g[1] * 60000 > NOW - 3 * DAY), 4, async ([g, i]) => { try { st.box[i] = espn.parseBox(await espn.summary(l, g[0]), g[2], st.names); } catch (x) { warn(l, 'box score retry', g[0], x.message); } });
  // Fill in missing NBA closing lines a few at a time; this builds the NBA-vs-market test.
  if (l === 'nba') await pool(st.games.filter((g) => g[7] == null && !g[9]).slice(-80), 4, async (g) => { try { const o = await espn.closingOdds(l, g[0]); g[7] = o.sp; g[8] = o.tot; if (o.sp == null) g[9] = 1; } catch (x) { if (x.status === 404) { g[7] = g[8] = null; g[9] = 1; } } });
  if (got.length) st.through = Math.max(st.through, ...got.map((x) => x[0][1]));
  st.updated = new Date(NOW).toISOString();
  write(l + '.json', st); console.log(l, 'games', st.games.length, 'new', got.length);
  return st;
}

// Rebuilt from nflverse at most twice a day. If that fails the old file stays.
async function snapsFor(st) {
  const old = read('nfl-snaps.json', null);
  if (old?.season === st.season && NOW - Date.parse(old.updated) < DAY / 2) return old;
  try { const s = { ...(await fetchSnaps(st.season, st.games)), updated: new Date(NOW).toISOString() }; write('nfl-snaps.json', s); console.log('snap counts', Object.keys(s.games).length); return s; }
  catch (x) { warn('nfl', 'snap counts', x.message); return old?.season === st.season ? old : null; }
}

async function publish(l, st, book, snaps) {
  const cfg = LEAGUES[l], games = unpack(st), R = fitRatings(games, cfg, NOW);
  let inj = [], injOK = true; try { inj = await espn.injuries(l); } catch (x) { injOK = false; warn(l, 'injuries', x.message); }
  const evs = (await espn.scoreboard(l, espn.ymd(new Date(NOW - DAY)) + '-' + espn.ymd(new Date(NOW + 2 * DAY))));
  let wx = {}; try { wx = await forecasts(l, evs.filter((e) => e.ms > NOW && e.ms <= NOW + 30 * 3600000)); } catch (x) { warn(l, 'weather', x.message); }
  const extra = evs.filter((e) => !e.off).map((e) => ({ h: e.home.id, a: e.away.id, ms: e.ms }));
  let n = 0;
  for (const e of evs) {
    if (e.off || e.state !== 'pre' || e.ms <= NOW || e.ms > NOW + 30 * 3600000 || (e.type !== 2 && e.type !== 3)) continue;
    const av = availability(inj, e.ms, l), m = predict(l, games, R, { h: e.home.id, a: e.away.id, n: e.n, ms: e.ms, wx: wx[e.id] || null, extra }, av, st.names, { snaps });
    if (!R.idx.has(e.home.id) || !R.idx.has(e.away.id)) continue;               // no history, no pick
    const fc = forecast(l, m, e.line, blend), pk = makePicks(l, m, e.line, fc, wx[e.id]), ph = fc.book;
    const p = { id: e.id, l, ms: e.ms, h: e.home.abbr, a: e.away.abbr, v: MODEL_VERSION, ts: NOW,
      model: { m: r1(m.margin), t: r1(m.total), p: r3(m.pHome) }, fc: { m: r1(fc.margin), t: r1(fc.total), p: r3(fc.p), w: fc.w }, adj: { m: r1(m.adj.home.margin - m.adj.away.margin), t: r1(m.adj.home.total + m.adj.away.total) },
      f: m.lines.filter((x) => Math.abs(x.margin) >= 0.05 || Math.abs(x.total) >= 0.05).map((x) => [x.key, r2(x.margin), r2(x.total)]),
      line: { sp: e.line?.sp ?? null, tot: e.line?.tot ?? null, ph: ph == null ? null : r3(ph) }, pick: { w: pk.w.side, s: pk.s?.side ?? null, t: pk.t?.side ?? null }, res: null };
    if (!injOK) p.noInj = 1; if (pk.t?.trial) p.trial = 1;
    if (wx[e.id] && !wx[e.id].indoor) p.wx = [Math.round(wx[e.id].wind), wx[e.id].wet, r1(wx[e.id].mm)];
    // Every listed regular, so the assumed chances of playing can be checked later.
    const reg = l === 'nba' ? m.scorers.flat() : l === 'nfl' && snaps ? [e.home.id, e.away.id].flatMap((t) => regulars(games, snaps, t, e.ms, cfg)) : [];
    p.inj = reg.map((s) => [s, av(s.id, s.name)]).filter(([s, a]) => a && a.p > 0 && s.missed <= 30).map(([s, a]) => [s.id, a.status, a.p, null]);
    if (!p.inj.length) delete p.inj;
    if (l === 'nba' && m.scorers) {
      let L = {}; try { L = await espn.propLines(l, e.id); } catch { /* lines often appear only on game day */ }
      p.props = m.scorers.flatMap((S) => { return S.filter((s) => L[s.id] != null && !av(s.id)).slice(0, 3).map((s) => { const q = pointsProp(s, extraMissing(S, s, av), L[s.id]); return { id: s.id, n: s.name, x: r1(q.proj), ln: L[s.id], p: r3(q.pOver), y: null }; }); });
    }
    const i = book.picks.findIndex((x) => x.id === e.id);
    if (i < 0) book.picks.push(p); else if (book.picks[i].ms > NOW && !book.picks[i].res) book.picks[i] = p;
    n++;
  }
  console.log(l, 'published', n);
}

function grade(states, book, snaps) {
  let n = 0;
  for (const p of book.picks) {
    if (p.res || p.ms > NOW) continue;
    const st = states[p.l], i = st?.games.findIndex((g) => g[0] === p.id) ?? -1; if (i < 0) continue;
    const g = st.games[i]; p.res = { hs: g[4], as: g[5] }; p.close = { sp: g[7], tot: g[8] }; n++;
    settle(p, st.box?.[i] || snaps?.games?.[p.id]);
  }
  // Props wait for the box score, which can come later than the final score.
  for (const p of book.picks) if (p.res && p.props?.some((q) => q.y == null && !q.out)) settleProps(p, states[p.l]?.box?.[states[p.l].games.findIndex((g) => g[0] === p.id)]);
  // NFL snap counts arrive a day or two after the game.
  for (const p of book.picks) if (p.res && p.l === 'nfl' && p.inj?.some((x) => x[3] == null)) settle(p, snaps?.games?.[p.id]);
  console.log('graded', n);
}
// box = [[id, pts, id, pts...] home, away]; a player who is not in it did not play.
function settleProps(p, box) {
  if (!box) return;
  for (const q of p.props) { q.y = null; for (const b of box) for (let k = 0; k < b.length; k += 2) if (b[k] === q.id) q.y = b[k + 1]; if (q.y == null) q.out = 1; }
}
function settle(p, b) { if (b) for (const x of p.inj || []) x[3] = b.some((s) => s.includes(x[0])) ? 1 : 0; }

// Soccer keeps its own file. Same rules: rewritten hourly until kickoff, frozen
// after, graded from the final score.
async function soccer() {
  const bk = read('soccer.json', { picks: [] }), W = NOW + 30 * 3600000, lgs = Object.keys(SOCCER), day = (ms) => espn.ymd(new Date(ms)), want = new Map();
  const ask = (ms, lg) => { const k = day(ms); if (!want.has(k)) want.set(k, new Set()); want.get(k).add(lg); };
  for (let t = NOW; t < W + DAY; t += DAY) for (const lg of lgs) ask(Math.min(t, W), lg);
  for (const p of bk.picks) if (!p.res && !p.off && p.ms <= NOW) ask(p.ms, p.lg);
  const seen = new Map(), bad = new Set();
  await pool([...want], 3, async ([k, s]) => { try { const r = await espn.soccerBoard([...s], k); r.evs.forEach((e) => seen.set(e.id, e)); r.failed.forEach((x) => bad.add(x)); } catch { s.forEach((x) => bad.add(x)); } });
  let locked = 0, graded = 0;
  for (const p of bk.picks) {
    if (p.res || p.ms > NOW) continue; const e = seen.get(p.id);
    if (e?.done && !e.off && e.home.score != null && e.away.score != null) { p.res = { hs: e.home.score, as: e.away.score }; graded++; }
    else if (e?.off || p.ms < NOW - 5 * DAY) p.off = 1;                         // called off: never counted
  }
  for (const e of seen.values()) {
    if (e.off || e.state !== 'pre' || e.ms <= NOW || e.ms > W) continue;
    const c = soccerCall(e.line); if (!c) continue;                             // no price, no pick
    const p = { id: e.id, lg: e.lg, ms: e.ms, h: e.home.abbr, a: e.away.abbr, v: MODEL_VERSION, ts: NOW, line: e.line, p: c.p.map(r3), over: c.over == null ? null : r3(c.over), pick: { w: c.side, t: c.ou }, res: null };
    const i = bk.picks.findIndex((x) => x.id === e.id); locked++;
    if (i < 0) bk.picks.push(p); else if ((bk.picks[i].ms > NOW || bk.picks[i].off) && !bk.picks[i].res) bk.picks[i] = p;
  }
  bk.picks.sort((a, b) => a.ms - b.ms); bk.updated = new Date(NOW).toISOString(); write('soccer.json', bk);
  if (bad.size) warn('soccer', 'did not load', [...bad].join(' '));
  console.log('soccer locked', locked, 'graded', graded);
}

const book = read('picks.json', { picks: [] }), states = {};
for (const l of ['nba', 'nfl', 'cfb']) { try { states[l] = await ingest(l); } catch (x) { warn(l, 'ingest', x.message); states[l] = read(l + '.json', null); } }
const snaps = states.nfl ? await snapsFor(states.nfl) : null;
grade(states, book, snaps);
const blend = { updated: new Date(NOW).toISOString(), leagues: { ...read('blend.json', {}).leagues } };
for (const l of ['nba', 'nfl', 'cfb']) { try { const b = learnBlend(l, states[l]); if (b) blend.leagues[l] = b; } catch (x) { warn(l, 'blend', x.message); } }
write('blend.json', blend); console.log('model weight', JSON.stringify(Object.fromEntries(Object.entries(blend.leagues).map(([k, b]) => [k, b.w]))));
for (const l of ['nba', 'nfl', 'cfb']) if (states[l]) { try { await publish(l, states[l], book, l === 'nfl' ? snaps : null); } catch (x) { warn(l, 'publish', x.message); } }
try { await soccer(); } catch (x) { warn('soccer', x.message); }
book.picks.sort((a, b) => a.ms - b.ms); book.updated = new Date(NOW).toISOString();
book.runs = [...(book.runs || []), Math.round(NOW / 60000)].filter((t) => t > NOW / 60000 - 2880);   // when the job reported, last 48 hours
book.report = { updated: book.updated, locked: book.picks.length, graded: book.picks.filter((p) => p.res).length, waiting: book.picks.filter((p) => !p.res).length, problems };
write('picks.json', book);
console.log('picks on file', book.picks.length, 'problems', problems);
if (problems > 5) process.exitCode = 1;
