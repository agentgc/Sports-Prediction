import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LEAGUES, unpack, fitRatings, predict, scorerAdjust, qbAdjust, makePicks, gradePick, summarize, pointsProp, propLabel, noVig, keyScorers, regulars, regularsAdjust, weatherAdjust, backToBack, tradedScorers, gradeFactors, gradeStatuses, AVAILABILITY, BREAK_EVEN, coverProb, betVerdict } from '../js/model.js';
import { atKickoff, forecasts, forecastURL, STADIUM } from '../js/weather.js';
import { buildSnaps, parseCSV } from '../scripts/nflverse.mjs';
import * as espn from '../js/espn.js';
import { availability, extraMissing } from '../js/inputs.js';
import * as fx from './fixtures.mjs';
const nba = JSON.parse(fs.readFileSync(new URL('../data/nba.json', import.meta.url)));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);

test('ratings never use games from the future', () => {
  const g = unpack(nba), t = g[200].ms, a = fitRatings(g, LEAGUES.nba, t), b = fitRatings(g.slice(0, 200).filter((x) => x.ms < t), LEAGUES.nba, t);
  near(a.mu, b.mu); near(a.off[a.idx.get('24')], b.off[b.idx.get('24')]);
});
test('a star out hits the total half as hard as the margin, and both are capped', () => {
  const S = [{ id: '1', name: 'Star', ppg: 30, share: 1, missed: 0 }], out = () => ({ p: 0, status: 'Out' }), r = scorerAdjust(S, out, LEAGUES.nba);
  near(r.margin, -3.6); near(r.total, -1.8);
  const many = Array.from({ length: 6 }, (_, i) => ({ id: String(i), name: 'x', ppg: 25, share: 1, missed: 0 })), c = scorerAdjust(many, out, LEAGUES.nba);
  assert.equal(c.margin, -6); assert.equal(c.total, -3); assert.ok(c.capped);
});
test('a star already out for weeks is barely docked; a returning star adds points', () => {
  const gone = scorerAdjust([{ id: '1', name: 'x', ppg: 30, share: 0.1, missed: 20 }], () => ({ p: 0, status: 'Out' }), LEAGUES.nba); near(gone.total, -0.18);
  const back = scorerAdjust([{ id: '1', name: 'x', ppg: 30, share: 0.4, missed: 1 }], () => null, LEAGUES.nba); assert.ok(back.total > 0);
});
test('regular starting quarterback out moves the line, backup out does not', () => {
  const av = () => ({ p: 0, status: 'Out' });
  near(qbAdjust({ name: 'A', share: 1 }, av, LEAGUES.nfl).margin, -5); assert.equal(qbAdjust({ name: 'A', share: 0.4 }, av, LEAGUES.nfl).margin, 0);
});
test('spread and total picks point the right way for favorites and underdogs', () => {
  const m = { margin: -2, total: 220, pHome: 0.44 };
  let p = makePicks('nba', m, { sp: 4.5, tot: 211.5 }); assert.equal(p.w.side, 'a'); assert.equal(p.s.side, 'h'); assert.equal(p.t.side, 'o'); assert.equal(p.t.label, 'Big gap');
  p = makePicks('nba', m, { sp: 1.5, tot: 221 }); assert.equal(p.s.side, 'a'); assert.equal(p.t.side, 'u'); assert.equal(p.t.label, 'Toss-up');
  p = makePicks('nba', m, null); assert.equal(p.s, null); assert.equal(p.t, null);
});
test('grading: SA 93, NY 91 at NY +4.5, total 211.5', () => {
  const b = { line: { sp: 4.5, tot: 211.5 }, res: { hs: 91, as: 93 } };
  assert.deepEqual(gradePick({ ...b, pick: { w: 'a', s: 'h', t: 'u' } }), { w: 'W', s: 'W', t: 'W' });
  assert.deepEqual(gradePick({ ...b, pick: { w: 'h', s: 'a', t: 'o' } }), { w: 'L', s: 'L', t: 'L' });
  assert.deepEqual(gradePick({ line: { sp: -2, tot: 184 }, res: { hs: 93, as: 91 }, pick: { w: 'h', s: 'h', t: 'o' } }), { w: 'W', s: 'P', t: 'P' });
  assert.equal(gradePick({ line: {}, pick: {}, res: null }), null);
});
test('summary: Brier for model and market on the same games', () => {
  const s = summarize([{ line: { sp: -3, tot: 200, ph: 0.6 }, model: { p: 0.7, t: 195 }, pick: { w: 'h', s: 'h', t: 'u' }, res: { hs: 100, as: 90 } }]);
  near(s.brier, 0.09); near(s.vsMarket.market, 0.16); assert.equal(s.under, 1); near(s.avgTotGap, -5); assert.deepEqual(s.t, { W: 1, L: 0, P: 0 });
});
test('no-vig price', () => { near(noVig(-110, -110), 0.5); assert.ok(noVig(-471, 364) > 0.78); assert.equal(noVig(null, 100), null); });
test('props: symmetric, never labelled High, thin samples stay Low', () => {
  const s = { recent: 25, ppg: 25, games: 30 }; assert.ok(pointsProp(s, 0, 25.5).pOver < 0.5); assert.ok(pointsProp(s, 0, 15.5).call === 'Yes'); assert.equal(pointsProp(s, 0, null).call, null);
  assert.equal(propLabel(0.95, 40).label, 'Medium confidence'); assert.equal(propLabel(0.95, 12).label, 'Low confidence'); assert.equal(propLabel(0.52, 40).call, 'Toss-up');
  assert.ok(pointsProp(s, 400, null).boost <= 3);
});
test('ESPN scoreboard: home spread sign, live lines, no lines on finals', () => {
  const e = espn.parseEvent(fx.event({ id: '1', date: '2026-12-26T21:30Z', h: 11, a: 4, nfl: 1, line: { sp: 9.5, tot: 53.5, hml: 364, aml: -471 } }));
  assert.deepEqual([e.line.sp, e.line.tot, e.line.hml, e.line.aml], [9.5, 53.5, 364, -471]); assert.equal(e.home.abbr, 'IND');
  const f = espn.parseEvent(fx.event({ id: '2', date: '2026-12-25T17:00Z', h: 18, a: 24, state: 'post', hs: 91, as: 93 })); assert.ok(f.done); assert.equal(f.line, null); assert.equal(f.away.score, 93);
  assert.equal(espn.parseEvent({ id: 'x' }), null);
});
test('ESPN closing odds, injuries (id only in the link), props, box score', () => {
  assert.deepEqual(espn.parseCoreOdds(fx.coreOdds), { sp: 4.5, tot: 211.5 });
  const i = espn.parseInjuries({ injuries: [fx.injury(1, 4397183, 'Aaron Wiggins', 'Out')] }); assert.equal(i[0].id, '4397183'); assert.equal(i[0].team, '1');
  assert.deepEqual(espn.parseProps({ items: [fx.prop(7, 22.5), fx.prop(7, 22.5), fx.prop(7, 5.5, 'Total Assists')] }), { 7: 22.5 });
  assert.deepEqual(espn.parseBox(fx.box([[9, [[1, 'A', 30, 12], [2, 'B', null]]], [7, [[3, 'C', 20, 8]]]]), '9', {}), [['1', 12], ['3', 8]]);
  assert.equal(espn.parseBox({}, '9'), null);
});
test('injury list: past return date becomes 50/50, accents and Jr. still match', () => {
  const av = availability([{ id: '5', name: 'Nikola Jokić Jr.', status: 'Out', back: '2026-12-20' }, { id: '6', name: 'Z', status: 'Active' }], Date.parse('2026-12-26'));
  assert.equal(av('5').p, 0.5); assert.equal(av(null, 'Nikola Jokic').p, 0.5); assert.equal(av('6'), null);
});
test('a full prediction on the shipped data is sane', () => {
  const g = unpack(nba), t = Date.parse('2026-12-27T00:00Z'), m = predict('nba', g, fitRatings(g, LEAGUES.nba, t), { h: '18', a: '24', n: 0, ms: t }, () => null, nba.names);
  assert.ok(m.total > 180 && m.total < 260 && Math.abs(m.margin) < 25); near(m.home + m.away, m.total); assert.ok(m.scorers[1].some((s) => s.name === 'Victor Wembanyama'));
  assert.ok(Number.isFinite(extraMissing(m.scorers[0], m.scorers[0][0], () => null)));
});

/* ---- v2.1 ---- */
const D = 86400000, nfl = JSON.parse(fs.readFileSync(new URL('../data/nfl.json', import.meta.url))), snaps = JSON.parse(fs.readFileSync(new URL('../data/nfl-snaps.json', import.meta.url)));
test('ledger lines add up exactly to the projection, in both leagues', () => {
  for (const [l, st, h, a, env] of [['nba', nba, '18', '24', {}], ['nfl', nfl, '2', '12', { snaps }]]) {
    const g = unpack(st), t = g.at(-1).ms + 2 * D, m = predict(l, g, fitRatings(g, LEAGUES[l], t), { h, a, n: 0, ms: t, wx: { wind: 20, wet: 1 } }, () => null, st.names, env);
    near(m.margin, m.base.margin + m.lines.reduce((x, y) => x + y.margin, 0)); near(m.total, m.base.total + m.lines.reduce((x, y) => x + y.total, 0));
    assert.ok(m.lines.every((x) => Number.isFinite(x.margin) && Number.isFinite(x.total)));
  }
});
test('weather: windy and wet lowers the total, a roof raises it slightly, unknown does nothing', () => {
  const c = LEAGUES.nfl, w = weatherAdjust({ wind: 20, wet: 1 }, c); assert.ok(w.wind < -3 && w.wet < -4); assert.ok(weatherAdjust({ indoor: true }, c).wind > 1);
  assert.equal(weatherAdjust(null, c), null); assert.equal(weatherAdjust({ wind: 20, wet: 1 }, LEAGUES.cfb), null);
  near(weatherAdjust({ wind: 60, wet: 0 }, c).wind, weatherAdjust({ wind: 25, wet: 0 }, c).wind);
});
test('forecast: right hours, rain threshold, gaps and out-of-range give null', () => {
  const t0 = 1800000000, hourly = { time: Array.from({ length: 10 }, (_, i) => t0 + 3600 * i), wind_speed_10m: [0, 0, 10, 12, 14, 16, 0, 0, 0, 0], precipitation: [9, 9, 9, 0.5, 0.4, 0.3, 9, 9, 9, 9], temperature_2m: Array(10).fill(40) };
  const w = atKickoff({ hourly }, (t0 + 7200) * 1000); near(w.wind, 13); near(w.mm, 1.2); assert.equal(w.wet, 1); assert.equal(w.temp, 40);
  assert.equal(atKickoff({ hourly }, (t0 + 86400) * 1000), null); assert.equal(atKickoff({ hourly }, (t0 + 9 * 3600) * 1000), null); assert.equal(atKickoff({}, 0), null);
  assert.equal(atKickoff({ hourly: { ...hourly, wind_speed_10m: Array(10).fill(null) } }, (t0 + 7200) * 1000), null);
});
test('forecast: every NFL team has a stadium; roofs and neutral sites never call the network', async () => {
  const ids = new Set(nfl.games.flatMap((g) => [g[2], g[3]])); assert.equal(ids.size, 32); for (const i of ids) assert.ok(i in STADIUM, i);
  const e = (id, h, x = {}) => ({ id, state: 'pre', ms: 0, home: { id: h }, ...x });
  assert.deepEqual(await forecasts('nfl', [e('1', '6'), e('2', '9', { n: 1 }), e('3', '9', { indoor: true })]), { 1: { indoor: true }, 3: { indoor: true } });
  assert.deepEqual(await forecasts('cfb', [e('1', '9')]), {}); assert.match(forecastURL([[1, 2], [3, 4]]), /latitude=1%2C3&longitude=2%2C4/);
});
test('back-to-back: last night counts, two nights ago does not, unplayed games count', () => {
  const t = 100 * D, g = [{ h: '1', a: '2', ms: t - D }, { h: '3', a: '4', ms: t - 2 * D }];
  assert.ok(backToBack(g, '2', t)); assert.ok(!backToBack(g, '3', t)); assert.ok(backToBack([], '5', t, [{ h: '5', a: '6', ms: t - D }])); assert.ok(!backToBack([], '5', t, [{ h: '5', a: '6', ms: t }]));
});
test('traded scorer: old team loses, new team gains, gone after five games there', () => {
  const box = (id, p) => [[id, p], ['z', 1]], g = []; for (let i = 0; i < 10; i++) g.push({ id: 'a' + i, h: 'OLD', a: 'X', ms: i * D, box: box('p', 25) }, { id: 'b' + i, h: 'NEW', a: 'X', ms: i * D, box: box('q', 5) });
  g.push({ id: 'c', h: 'NEW', a: 'X', ms: 11 * D, box: box('p', 25) }); const [o, n] = tradedScorers(g, ['OLD', 'NEW'], 13 * D, LEAGUES.nba); assert.ok(o.margin < -1 && n.margin > 1);
  for (let i = 0; i < 4; i++) g.push({ id: 'd' + i, h: 'NEW', a: 'X', ms: (14 + i) * D, box: box('p', 25) }); assert.equal(tradedScorers(g, ['OLD', 'NEW'], 20 * D, LEAGUES.nba)[1].margin, 0);
});
test('NFL regulars: new absence costs, old absence barely, unlisted long absence ignored, capped', () => {
  const c = LEAGUES.nfl, out = () => ({ p: 0, status: 'Out' }), r = (o) => ({ id: '1', name: 'x', snap: 1, share: 1, missed: 0, ...o });
  near(regularsAdjust([r()], out, c).margin, -c.injMargin); near(regularsAdjust([r({ share: 0.1, missed: 8 })], out, c).margin, -0.1 * c.injMargin);
  assert.equal(regularsAdjust([r({ share: 0.3, missed: 5 })], () => null, c).margin, 0); assert.ok(regularsAdjust([r({ off: true })], () => null, c).margin < 0); assert.equal(regularsAdjust(Array(30).fill(r()), out, c).margin, -c.capInj);
  assert.ok(regulars(unpack(nfl), snaps, '12', Date.parse('2026-12-27'), c).length > 12);
});
test('injury odds depend on league and position; college uses only players listed out', () => {
  const L = [{ id: '1', name: 'A', status: 'Questionable', pos: 'QB' }, { id: '2', name: 'B', status: 'Questionable', pos: 'WR' }], f = availability(L, 0, 'nfl'); assert.equal(f('1').p, 0.52); assert.equal(f('2').p, 0.71);
  assert.equal(availability(L, 0, 'nba')('2').p, 0.5); assert.equal(availability(L, 0, 'cfb')('1'), null); assert.ok(AVAILABILITY.nfl.doubtful < 0.05);
});
test('live check: unproven under 100 games however good, then it can pass or fail', () => {
  const mk = (n, good) => Array.from({ length: n }, (_, i) => ({ l: 'nfl', model: { m: 0, t: good ? 40 : 50 }, f: [['wind', 0, good ? -5 : 5]], res: { hs: 20 + (i % 3), as: 20 } }));
  assert.equal(gradeFactors(mk(60, 1))['nfl:wind'].label, 'Unproven'); assert.equal(gradeFactors(mk(200, 1))['nfl:wind'].label, 'Holding up'); assert.equal(gradeFactors(mk(200, 0))['nfl:wind'].label, 'Hurting'); assert.deepEqual(gradeFactors([{ l: 'nba', res: { hs: 1, as: 0 } }]), {});
  assert.deepEqual(gradeStatuses([{ l: 'nba', inj: [['1', 'Day-To-Day', 0.5, 1], ['2', 'Day-To-Day', 0.5, 0], ['3', 'Day-To-Day', 0.5, null]] }]), [{ league: 'nba', status: 'Day-To-Day', n: 2, played: 0.5, assumed: 0.5 }]);
});
test('snap counts: matched to the right game, quarterbacks and bit players dropped, inactive flagged', () => {
  const s = parseCSV('game_id,pfr_game_id,player,pfr_player_id,position,team,offense_pct,defense_pct\n2026_01_KC_BUF,202609130buf,"Doe, J",DoeJ,WR,BUF,.9,0\n2026_01_KC_BUF,202609130buf,Q,Q1,QB,BUF,1,0\n2026_01_KC_BUF,202609130buf,B,B1,LB,KC,0,.1\n');
  const o = buildSnaps(s, [{ pfr_id: 'DoeJ', espn_id: '77.0', team: 'BUF', week: '1', status: 'RES' }, { pfr_id: 'B1', espn_id: '78', team: 'KC', week: '1', status: 'ACT' }], [['g1', Date.parse('2026-09-13T17:00Z') / 60000, '2', '12']], 2026);
  assert.deepEqual(o.games, { g1: [['77', 90], []] }); assert.equal(o.names[77], 'Doe, J'); assert.deepEqual(o.off, { 77: 1 });
});

test('cover probability shrinks to the market and verdicts stay paper-only', () => {
  near(BREAK_EVEN, 110 / 210, 1e-9);
  // A 2-point NBA gap is not a bet: shrunk cover chance stays under break-even + 3.
  const pk = makePicks('nba', { margin: 0, total: 220, pHome: 0.5 }, { sp: 2, tot: 218, hml: -110, aml: -110 });
  assert.ok(pk.s.pCover < BREAK_EVEN + 0.03 && pk.s.verdict.startsWith('No bet'));
  assert.ok(pk.t.pCover < BREAK_EVEN + 0.03 && pk.t.verdict.startsWith('No bet'));
  // Even a huge gap never becomes a proven bet.
  assert.ok(betVerdict(0.99, 'Big gap').startsWith('No bet'));
  assert.ok(betVerdict(0.99, 'Lean').startsWith('Paper only'));
  near(coverProb(0, 14), 0.5, 1e-6); assert.ok(coverProb(14, 14) < 0.66); // shrink: 1 sd gap != 84%
});
test('summary reports log loss vs market and closing-line value', () => {
  const picks = [
    { l: 'nba', model: { m: 5, t: 220, p: 0.7 }, line: { sp: -3, tot: 218, ph: 0.6 }, pick: { w: 'h', s: 'h', t: 'o' }, close: { sp: -4, tot: 220 }, res: { hs: 115, as: 105 } },
    { l: 'nba', model: { m: -5, t: 210, p: 0.3 }, line: { sp: 3, tot: 212, ph: 0.4 }, pick: { w: 'a', s: 'a', t: 'u' }, close: { sp: 2, tot: 214 }, res: { hs: 100, as: 110 } },
  ];
  const s = summarize(picks);
  assert.ok(s.vsMarket.logLossModel < s.vsMarket.logLossMarket);
  near(s.clv.s.avg, 0); near(s.clv.s.beat, 0.5); // home pick beat close by 1, away pick lost 1 near(s.clv.t.avg, 0); near(s.clv.t.beat, 0.5); // over beat close by 2, under lost 2
});

test('ESPN scoreboard range: one failed day does not sink the rest', async () => {
  const realFetch = globalThis.fetch;
  const ev = (id, date) => ({ events: [{ id, date, competitions: [{ competitors: [
    { homeAway: 'home', team: { id: '1', abbreviation: 'H' }, score: '1' },
    { homeAway: 'away', team: { id: '2', abbreviation: 'A' }, score: '0' }], status: { type: { state: 'pre' } } }] }] });
  globalThis.fetch = async (url) => {
    if (String(url).includes('dates=20261227')) return { ok: false, status: 400, json: async () => ({}) };
    const d = /dates=(\d{8})/.exec(String(url))[1];
    return { ok: true, status: 200, json: async () => ev(d, '2026-12-28T00:00Z') };
  };
  try {
    const out = await espn.scoreboard('nba', '20261226-20261228', { tries: 1 });
    assert.deepEqual(out.map((e) => e.id), ['20261226', '20261228']);
    globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({}) });
    await assert.rejects(() => espn.scoreboard('nba', '20261226-20261228', { tries: 1 }), /400/);
  } finally { globalThis.fetch = realFetch; }
});
