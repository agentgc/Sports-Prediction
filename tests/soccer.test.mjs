import test from 'node:test'; import assert from 'node:assert/strict';
import { soccerCall, gradeSoccer, summarizeSoccer } from '../js/soccer.js'; import { parseSoccer } from '../js/espn.js';
// Shape and prices copied from ESPN's live feed for Brentford at Coventry, Dec 30, 2026.
const odds = { provider: { id: '100', name: 'DraftKings' }, overUnder: 2.5, spread: 0.5, drawOdds: { moneyLine: 310 }, homeTeamOdds: { moneyLine: 310 }, awayTeamOdds: { moneyLine: -130 }, moneyline: { home: { close: { odds: '+310' } }, away: { close: { odds: '-130' } }, draw: { close: { odds: '+310' } } }, total: { over: { close: { line: 'o2.5', odds: '-165' } }, under: { close: { line: 'u2.5', odds: '+135' } } } };
const ev = (o, name = 'STATUS_SCHEDULED', state = 'pre') => ({ id: '1', date: '2026-12-30T19:30Z', season: { type: 14308 }, competitions: [{ status: { type: { name, state, completed: state === 'post' } }, odds: o, competitors: [{ homeAway: 'home', score: '0', team: { id: '388', abbreviation: 'COV' } }, { homeAway: 'away', score: '0', team: { id: '337', abbreviation: 'BRE' } }] }] });
test('ESPN soccer: three prices and goals, either shape, null odds on finals', () => {
  const want = { h: 310, d: 310, a: -130, tot: 2.5, o: -165, u: 135 }; assert.deepEqual(parseSoccer(ev([odds]), 'eng.1').line, want);
  const { moneyline, total, ...old } = odds; assert.deepEqual(parseSoccer(ev([{ ...old, overOdds: -165, underOdds: 135 }]), 'eng.1').line, want);
  assert.equal(parseSoccer(ev([null], 'STATUS_FULL_TIME', 'post'), 'eng.1').line, null); assert.ok(parseSoccer(ev([null], 'STATUS_ABANDONED', 'post'), 'eng.1').off);
});
test('three chances add to 1, no price means no pick', () => {
  const c = soccerCall({ h: 310, d: 310, a: -130, tot: 2.5, o: -165, u: 135 }); assert.ok(Math.abs(c.p[0] + c.p[1] + c.p[2] - 1) < 1e-9); assert.equal(c.side, 'a'); assert.ok(c.top > 0.53 && c.top < 0.54); assert.equal(c.ou, 'o');
  assert.equal(soccerCall({ h: 310, d: null, a: -130 }), null); assert.equal(soccerCall(null), null); assert.equal(soccerCall({ h: 100, d: 200, a: 300, tot: 2.5, o: null, u: null }).ou, null);
});
test('soccer grading: a draw beats both teams, whole-number totals can push', () => {
  const p = (w, hs, as, tot = 2.5, t = 'o') => ({ lg: 'eng.1', p: [0.5, 0.3, 0.2], line: { tot }, pick: { w, t }, res: { hs, as } });
  assert.deepEqual(gradeSoccer(p('h', 1, 1)), { y: 'd', w: 'L', t: 'L' }); assert.equal(gradeSoccer(p('d', 0, 0)).w, 'W'); assert.equal(gradeSoccer(p('h', 2, 1, 3)).t, 'P'); assert.equal(gradeSoccer(p('a', 0, 3)).w, 'W');
  const s = summarizeSoccer([p('h', 2, 0), p('h', 1, 1), { ...p('h', 0, 0), res: null }]); assert.equal(s.n, 2); assert.deepEqual(s.w, { W: 1, L: 1, P: 0 }); assert.equal(s.draws, 1); assert.ok(Math.abs(s.brier - (0.38 + 0.78) / 2) < 1e-9);
});
