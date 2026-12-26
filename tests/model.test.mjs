import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LEAGUES, unpack, fitRatings, predict, scorerAdjust, qbAdjust, makePicks, gradePick, summarize, pointsProp, propLabel, noVig, keyScorers } from '../js/model.js';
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
