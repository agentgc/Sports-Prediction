import { LEAGUES, MODEL_VERSION, unpack, fitRatings, predict, forecast, makePicks, pointsProp, gradePick, summarize, wilson, sampleLabel, gradeFactors, gradeStatuses, gradeProps, FACTOR_NAMES, NEED } from './model.js?v=3.2.0';
import * as espn from './espn.js?v=3.2.0';
import { availability, extraMissing } from './inputs.js?v=3.2.0';
import { forecasts } from './weather.js?v=3.2.0';
import { SOCCER, soccerCall, gradeSoccer, summarizeSoccer } from './soccer.js?v=3.2.0';

const $ = (s, r = document) => r.querySelector(s), main = $('#main'), DAY = 86400000;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sign = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(1).replace(/\.0$/, '');
const line = (x) => (x === 0 ? 'pick’em' : sign(x)), f1 = (x) => x.toFixed(1), pct = (x) => Math.round(100 * x) + '%';
const mem = { get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode or full */ } } };
const S = { league: 'nba', day: 0, seq: 0, timer: 0, rec: 'all', open: new Set() };
const local = (f) => fetch('data/' + f, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(f + ' missing'); return r.json(); });
const once = {}; const load = (f) => (once[f] ??= local(f).catch((e) => { delete once[f]; throw e; }));

/* ---------------------------------------------------------- season history */
// The daily job keeps data/ current. If it is behind, top up from ESPN here.
const hist = {};
function history(l) {
  return (hist[l] ??= (async () => {
    const st = await load(l + '.json'), games = unpack(st); let behind = false;
    const from = st.through * 60000;
    if (Date.now() - from > DAY / 2) {
      try {
        const have = new Set(games.map((g) => g.id)), start = Math.max(from - DAY, Date.now() - 21 * DAY); behind = from < start;
        const evs = await espn.scoreboard(l, espn.ymd(new Date(start)) + '-' + espn.ymd(new Date()));
        for (const e of evs) if (e.done && !e.off && !have.has(e.id) && (e.type === 2 || e.type === 3)) games.push({ id: e.id, ms: e.ms, h: e.home.id, a: e.away.id, hs: e.home.score, as: e.away.score, n: e.n, box: null, qb: null });
        games.sort((x, y) => x.ms - y.ms);
      } catch { behind = true; }
    }
    return { games, names: st.names || {}, behind, through: games.at(-1)?.ms };
  })().catch((e) => { delete hist[l]; throw e; }));
}

/* ------------------------------------------------------------------ picks */
const skeleton = () => Array.from({ length: 3 }, () => '<div class="card" aria-hidden="true"><div class="sk"></div><div class="sk"></div><div class="sk"></div><div class="sk"></div></div>').join('');

function picksShell() {
  const days = Array.from({ length: 8 }, (_, i) => i - 1).map((d) => { const t = new Date(Date.now() + d * DAY); return `<button class="chip" data-day="${d}" aria-pressed="${d === S.day}">${d === 0 ? 'Today' : t.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })}</button>`; }).join('');
  main.innerHTML = `<div class="row" role="group" aria-label="League">${[...Object.entries(LEAGUES), ['soc', { name: 'Soccer' }]].map(([k, c]) => `<button class="chip" data-league="${k}" aria-pressed="${k === S.league}">${c.name}</button>`).join('')}</div>
  <div class="row" role="group" aria-label="Day">${days}</div><p class="status" id="st" role="status">Loading games…</p><div id="games" aria-busy="true">${skeleton()}</div>`;
}

async function showPicks(quiet) {
  clearTimeout(S.timer); const seq = ++S.seq, l = S.league, key = `${l}:${espn.ymd(new Date(Date.now() + S.day * DAY))}`;
  if (!quiet) picksShell();
  const st = $('#st'), box = $('#games'), live = () => seq === S.seq && box?.isConnected;
  if (l === 'soc') return showSoccer(key, st, box, live, quiet);
  const cached = mem.get(key); let evs, stale = null;
  // Weather needs the game list, so it chains off the scoreboard. NBA also asks
  // for the day before, to spot back-to-backs that have not been played yet.
  const evP = espn.scoreboard(l, key.split(':')[1]), prior = espn.ymd(new Date(Date.now() + (S.day - 1) * DAY));
  const [evR, histR, injR, bookR, wxR, preR, snapR, blR] = await Promise.allSettled([evP, history(l), espn.injuries(l), load('picks.json'),
    l === 'nfl' ? evP.then((v) => skies(key, v)) : {}, l === 'nba' ? (once['d' + prior] ??= espn.scoreboard(l, prior).catch((x) => { delete once['d' + prior]; throw x; })) : [], l === 'nfl' ? load('nfl-snaps.json') : null, load('blend.json')]);
  if (!live()) return;
  if (evR.status === 'fulfilled') { evs = evR.value; mem.set(key, { at: Date.now(), evs }); } else if (cached) { evs = cached.evs; stale = cached.at; }
  if (!evs) {
    if (quiet) { st.textContent = 'Could not refresh. Showing the last update.'; schedule([]); return; }
    box.innerHTML = `<div class="card msg"><p><b>Games didn’t load.</b></p><p>${esc(navigator.onLine === false ? 'You look offline.' : evR.reason?.message || 'ESPN did not answer')}. Check your connection, then try again.</p><button class="chip" data-retry>Try again</button></div>`;
    st.textContent = ''; box.setAttribute('aria-busy', 'false'); return;
  }
  const H = histR.value, inj = injR.value || [], graded = gradeFactors(bookR.value?.picks || []), locked = new Map((bookR.value?.picks || []).map((p) => [p.id, p])), notes = [];
  if (stale) notes.push(`ESPN isn’t answering. Showing games saved at ${new Date(stale).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`);
  if (!H) notes.push('Season results didn’t load, so there are no picks right now.');
  else if (H.behind) notes.push('Season results are out of date, so the model’s own numbers are weaker than usual.');
  if (injR.status === 'rejected') notes.push(l === 'cfb' ? 'College injury list didn’t load. Missing quarterbacks are not counted.' : 'Injury report didn’t load. Picks ignore injuries for now.');
  if (wxR.status === 'rejected' && evR.status === 'fulfilled') notes.push('Weather didn’t load. Outdoor totals ignore it for now.');
  if (snapR.status === 'rejected') notes.push('NFL snap counts didn’t load. Only quarterback injuries count for now.');
  st.innerHTML = notes.length ? notes.map((n) => `<span class="note">${esc(n)}</span>`).join('<br>') : `Updated ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. Lines are ESPN’s DraftKings feed.`;
  const env = { graded, blend: blR.value || null, snaps: snapR.value || null, wx: wxR.value || {}, wxFail: wxR.status === 'rejected', extra: (preR.value || []).filter((e) => !e.off).map((e) => ({ h: e.home.id, a: e.away.id, ms: e.ms })) };
  const order = { in: 0, pre: 1, post: 2 }; evs.sort((a, b) => order[a.state] - order[b.state] || a.ms - b.ms);
  const R = H && fitRatings(H.games, LEAGUES[l], Date.now());
  S.ctx = new Map();
  if (!evs.length) box.innerHTML = `<div class="card msg"><p><b>No ${esc(LEAGUES[l].name)} games on this day.</b></p><p>Pick another day above.</p></div>`;
  else box.innerHTML = evs.map((e) => { try { return card(l, e, H, R, inj, locked.get(e.id), env); } catch (x) { console.error(x); return `<div class="card">${teams(e)}<p class="note">This game’s pick couldn’t be worked out.</p></div>`; } }).join('');
  box.setAttribute('aria-busy', 'false');
  box.querySelectorAll('details[data-k]').forEach((d) => { if (S.open.has(d.dataset.k)) d.open = true; });
  place(); schedule(evs);
}
// A forecast barely moves in half an hour, so keep it that long.
const wxMem = {};
function skies(key, evs) { const c = wxMem[key]; if (c && Date.now() - c.at < 1800000) return c.p; const p = forecasts(S.league, evs); wxMem[key] = { at: Date.now(), p }; p.catch(() => { delete wxMem[key]; }); return p; }
function schedule(evs) {
  clearTimeout(S.timer);
  const soon = evs.some((e) => e.state === 'in' || (e.state === 'pre' && Math.abs(e.ms - Date.now()) < 3600000));
  S.timer = setTimeout(function tick() { if (document.hidden) { S.timer = setTimeout(tick, 15000); return; } if (route() === 'picks') showPicks(true); }, soon ? 60000 : 600000);
}

const logo = (t) => (/^https:\/\/a\.espncdn\.com\//.test(t.logo) ? `<img src="https://a.espncdn.com/combiner/i?img=${encodeURIComponent(new URL(t.logo).pathname)}&amp;w=60&amp;h=60" width="30" height="30" alt="" loading="lazy" decoding="async">` : '<span></span>');
function teams(e, m) {
  const when = e.state === 'pre' ? (e.off ? e.status : new Date(e.ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })) : e.status;
  const row = (t, est) => `<div class="team">${logo(t)}<span><b>${t.rank ? '#' + t.rank + ' ' : ''}${esc(t.name)}</b><small>${esc(t.rec)}</small></span><span class="score${e.state === 'pre' ? ' est' : ''}">${e.state === 'pre' ? (est == null ? '' : Math.round(est)) : t.score ?? ''}</span></div>`;
  return `<div class="when"><span>${esc(when)}</span><span>${e.state === 'pre' && m ? 'Projected' : e.state === 'in' ? 'Live' : ''}</span></div>${row(e.away, m?.away)}${row(e.home, m?.home)}`;
}

const gauge = (p, book) => `<div class="gauge" aria-hidden="true"><i data-l="0" data-w="${100 * p}"></i>${book == null ? '' : `<u data-l="${100 * book}"></u>`}</div>`;
function card(l, e, H, R, inj, lock, env) {
  if (!H || !R.idx.has(e.home.id) || !R.idx.has(e.away.id) || e.off) return `<article class="card game">${teams(e)}${H && !e.off ? '<p class="sub">No pick. Not enough results on file for one of these teams.</p>' : ''}</article>`;
  if (e.state !== 'pre') return `<article class="card game">${teams(e)}${lock ? lockedTable(e, lock) : '<p class="sub">No pick was locked before this game started, so nothing is graded.</p>'}</article>`;
  const wx = env.wx[e.id] || null, av = availability(inj, e.ms, l), m = predict(l, H.games, R, { h: e.home.id, a: e.away.id, n: e.n, ms: e.ms, wx, extra: env.extra }, av, H.names, env), fc = forecast(l, m, e.line, env.blend), pk = makePicks(l, m, e.line, fc, wx), w = pk.w;
  S.ctx.set(e.id, { l, e, m, av });
  const nm = (x) => esc((x === 'h' ? e.home : e.away).abbr), own = w.side === 'h' ? m.pHome : 1 - m.pHome, bk = w.mkt == null ? null : w.side === 'h' ? w.mkt : 1 - w.mkt;
  const news = pk.s?.label === 'Big gap' || pk.t?.label === 'Big gap';
  return `<article class="card game">${teams(e, { home: (fc.total + fc.margin) / 2, away: (fc.total - fc.margin) / 2 })}
  <div class="call${w.label === 'Toss-up' ? ' toss' : ''}"><b>${w.label === 'Toss-up' ? 'Toss-up' : nm(w.side) + ' to win'}</b><span>${w.label === 'Toss-up' ? `${nm(w.side)} ` : ''}${pct(w.p)}</span></div>${gauge(w.p, bk)}
  <p class="sub">${bk == null ? 'No sportsbook price yet, so this is the model alone.' : `Sportsbook ${pct(bk)}. Our model on its own ${pct(own)}.`}</p>
  ${pk.t?.trial ? '<p class="note">On trial: bad weather leans Under here. It is being tracked, not recommended.</p>' : ''}${m.thin ? '<p class="note">Few games on file for one team, so the model’s own number is a rough guess.</p>' : ''}
  <details data-k="${e.id}s"><summary>Spread and total<em>No pick</em></summary><div>${leans(l, e, m, pk, nm)}${news ? '<p class="note">The model is far from the sportsbook here. That usually means it is missing news.</p>' : ''}</div></details>
  <details data-k="${e.id}w"><summary>Why the model says that</summary><div>${why(l, e, m, LEAGUES[l], env, fc)}</div></details>
  <details data-k="${e.id}p" data-props="${e.id}"><summary>Player props</summary><div></div></details></article>`;
}
function leans(l, e, m, pk, nm) {
  const row = (n, ln, own, lean) => `<tr><th scope="row">${n}</th><td>${ln}</td><td>${own}</td><td>${lean}</td></tr>`, L = e.line || {};
  return `<table class="data"><thead><tr><th></th><th>Line</th><th>Model</th><th>Model leans</th></tr></thead><tbody>${row('Spread', L.sp == null ? 'None yet' : `${esc(e.home.abbr)} ${line(L.sp)}`, `${esc(e.home.abbr)} ${line(-Math.round(m.margin * 10) / 10)}`, pk.s ? `${nm(pk.s.side)} ${line(pk.s.side === 'h' ? L.sp : -L.sp)}` : 'Neither')}${row('Total', L.tot ?? 'None yet', f1(m.total), l === 'nba' ? 'Not used' : pk.t ? (pk.t.side === 'o' ? 'Over' : 'Under') : 'Neither')}</tbody></table>
  <p class="sub">Not picks. Leans like these have won about half the time, and 52.4% is needed to break even. They are locked and graded so we can see if that changes.</p>`;
}

const verdict = (g) => { const n = g?.n || 0, x = g?.label || 'Unproven'; return `<span class="tag${x === 'Holding up' ? ' w' : x === 'Hurting' ? ' l' : ' un'}">${x}</span><small>${n} graded</small>`; };
function detail(x, cfg) {
  const li = (t) => `<li>${t}</li>`, its = x.items || [];
  if (x.key === 'wind') return x.wx.indoor ? 'Roof: no wind, compared with an average game' : `${Math.round(x.wx.wind)} mph, compared with ${cfg.wx.avgWind} in an average game (roofs count as 0)`;
  if (x.key === 'wet') return x.wx.indoor ? 'Roof: dry' : x.wx.wet ? `${(x.wx.mm / 25.4).toFixed(2)} inches expected during the game` : 'Dry forecast';
  if (x.key === 'b2b') return 'Second game in two nights';
  const rows = its.slice(0, 6).map((i) => li(`${esc(i.name)}, ${esc(i.status.toLowerCase())}${i.ppg ? `, ${f1(i.ppg)} points a game` : ''}. In ${pct(i.share)} of the team’s recent games.`));
  if (its.length > 6) rows.push(li(`and ${its.length - 6} more`));
  return rows.length ? `<ul>${rows.join('')}</ul>` : x.key === 'regulars' || x.key === 'scorers' || x.key === 'trade' ? 'Several small changes' : '';
}
function why(l, e, m, cfg, env, fc) {
  const b = m.base, H = e.home.abbr, lead = (x) => (Math.abs(x) < 0.05 ? 'Even' : `${esc((x > 0 ? e.home : e.away).abbr)} by ${f1(Math.abs(x))}`), cell = (x) => (Math.abs(x) < 0.05 ? '0' : sign(x));
  const who = (x) => (x.side ? `${esc((x.side === 'h' ? e.home : e.away).abbr)}: ` : '');
  const used = m.lines.filter((x) => Math.abs(x.margin) >= 0.05 || Math.abs(x.total) >= 0.05), idle = [...new Set(m.lines.filter((x) => !used.some((u) => u.key === x.key)).map((x) => FACTOR_NAMES[x.key].toLowerCase()))];
  const gaps = [];
  if (l === 'nfl' && !env.wx[e.id]) gaps.push(e.n ? 'Weather: not checked at neutral sites.' : env.wxFail ? 'Weather: didn’t load.' : 'Weather: no forecast this far ahead.');
  if (l === 'nfl' && !env.snaps) gaps.push('Other regulars: snap counts didn’t load.');
  if (l === 'cfb') gaps.push('College counts only a starting quarterback listed out, and ESPN’s college injury list misses many players. Weather, rest and travel are not used.');
  return `<div class="wide"><table class="data led"><thead><tr><th>Step</th><th>${esc(H)} margin</th><th>Total</th><th>Live check</th></tr></thead><tbody>
  <tr><th scope="row">Results alone<small>${e.n ? 'Neutral site, no home bump' : `Includes ${cfg.hfa} for home`}</small></th><td>${cell(b.margin)}</td><td>${f1(b.total)}</td><td></td></tr>
  ${used.map((x) => { const d = detail(x, cfg); return `<tr><th scope="row">${who(x)}${FACTOR_NAMES[x.key]}${x.capped ? ' (at the limit)' : ''}</th><td>${cell(x.margin)}</td><td>${cell(x.total)}</td><td>${verdict(env.graded[l + ':' + x.key])}</td></tr>${d ? `<tr class="more"><td colspan="4">${d}</td></tr>` : ''}`; }).join('')}
  <tr class="sum"><th scope="row">Model on its own<small>${lead(m.margin)}</small></th><td>${cell(m.margin)}</td><td>${f1(m.total)}</td><td></td></tr>
  ${fc.book == null ? '' : `<tr class="sum"><th scope="row">Forecast shown above<small>${fc.w ? `Sportsbook line, moved ${pct(fc.w)} of the way to the model` : 'The sportsbook line. The model has not earned a say in this league yet'}</small></th><td>${cell(fc.margin)}</td><td>${f1(fc.total)}</td><td></td></tr>`}</tbody></table></div>
  ${idle.length ? `<p class="sub">Checked, no change: ${idle.join(', ')}.</p>` : ''}${gaps.map((g) => `<p class="note">${g}</p>`).join('')}
  <p class="sub">Tested on past seasons (see How it works). Each one stays Unproven until ${NEED} live games have been graded with it and it has clearly helped.</p>`;
}

const tagOf = (x) => (x ? `<span class="tag ${x.toLowerCase()}">${{ W: 'Right', L: 'Wrong', P: 'Push' }[x]}</span>` : '');
function lockedTable(e, p) {
  const nm = (s) => esc(s === 'h' ? p.h : p.a), g = e.done && e.home.score != null ? gradePick({ ...p, res: { hs: e.home.score, as: e.away.score } }) : {}, f = p.fc?.p ?? p.model.p;
  const lean = [p.pick.s ? `${nm(p.pick.s)} ${line(p.pick.s === 'h' ? p.line.sp : -p.line.sp)} ${tagOf(g.s)}` : '', p.pick.t ? `${p.pick.t === 'o' ? 'Over' : 'Under'} ${p.line.tot} ${tagOf(g.t)}` : ''].filter(Boolean);
  return `<div class="call"><b>${nm(p.pick.w)} to win</b><span>${pct(p.pick.w === 'h' ? f : 1 - f)}</span>${tagOf(g.w)}</div>${lean.length ? `<p class="sub">Test leans: ${lean.join(', ')}</p>` : ''}<p class="sub">Locked ${new Date(p.ts).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}, before the game started.</p>`;
}

/* ----------------------------------------------------------------- soccer */
async function showSoccer(key, st, box, live, quiet) {
  delete once['soccer.json'];
  const [b, k] = await Promise.allSettled([espn.soccerBoard(Object.keys(SOCCER), key.split(':')[1]), load('soccer.json')]); if (!live()) return;
  const cached = mem.get(key); let evs = b.value?.evs, stale = null; if (evs) mem.set(key, { at: Date.now(), evs }); else if (cached) { evs = cached.evs; stale = cached.at; }
  if (!evs) {
    if (quiet) { st.textContent = 'Could not refresh. Showing the last update.'; schedule([]); return; }
    box.innerHTML = '<div class="card msg"><p><b>Games didn’t load.</b></p><p>Check your connection, then try again.</p><button class="chip" data-retry>Try again</button></div>'; st.textContent = ''; box.setAttribute('aria-busy', 'false'); return;
  }
  const lock = new Map((k.value?.picks || []).map((p) => [p.id, p])), order = { in: 0, pre: 1, post: 2 };
  const note = stale ? `ESPN isn’t answering. Showing games saved at ${new Date(stale).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : b.value.failed.length ? `Didn’t load: ${b.value.failed.map((x) => SOCCER[x]).join(', ')}.` : '';
  st.innerHTML = note ? `<span class="note">${note}</span>` : `Updated ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. Lines are ESPN’s DraftKings feed.`;
  box.innerHTML = !evs.length ? '<div class="card msg"><p><b>No soccer games on this day.</b></p><p>Pick another day above. Covers the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and MLS.</p></div>'
    : Object.entries(SOCCER).map(([lg, n]) => { const E = evs.filter((e) => e.lg === lg).sort((x, y) => order[x.state] - order[y.state] || x.ms - y.ms); return E.length ? `<h2>${n}</h2>${E.map((e) => socCard(e, lock.get(e.id))).join('')}` : ''; }).join('');
  box.setAttribute('aria-busy', 'false'); box.querySelectorAll('details[data-k]').forEach((d) => { if (S.open.has(d.dataset.k)) d.open = true; }); place(); schedule(evs);
}
const socName = (w, h, a) => (w === 'd' ? 'Draw' : `${esc(w === 'h' ? h : a)} to win`);
const threeWay = (p, h, a) => `<div class="tri">${[[a, p[2]], ['Draw', p[1]], [h, p[0]]].map(([n, x]) => `<span>${esc(n)}</span><div class="gauge" aria-hidden="true"><i data-l="0" data-w="${100 * x}"></i></div><b>${pct(x)}</b>`).join('')}</div>`;
function socCard(e, lock) {
  const H = e.home.abbr, A = e.away.abbr;
  if (e.off) return `<article class="card game">${teams(e)}</article>`;
  if (e.state !== 'pre') {
    if (!lock || lock.off) return `<article class="card game">${teams(e)}<p class="sub">No pick was locked before this game started, so nothing is graded.</p></article>`;
    const g = e.done && e.home.score != null ? gradeSoccer({ ...lock, res: { hs: e.home.score, as: e.away.score } }) : {};
    return `<article class="card game">${teams(e)}<div class="call"><b>${socName(lock.pick.w, H, A)}</b><span>${pct(Math.max(...lock.p))}</span>${tagOf(g.w)}</div>${threeWay(lock.p, H, A)}${lock.pick.t ? `<p class="sub">Goals: ${lock.pick.t === 'o' ? 'Over' : 'Under'} ${lock.line.tot} ${tagOf(g.t)}</p>` : ''}<p class="sub">Locked ${new Date(lock.ts).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}, before the game started.</p></article>`;
  }
  const c = soccerCall(e.line); if (!c) return `<article class="card game">${teams(e)}<p class="sub">No sportsbook price yet, so no pick.</p></article>`;
  const L = e.line, close = c.top < 0.45;
  return `<article class="card game">${teams(e)}<div class="call${close ? ' toss' : ''}"><b>${close ? 'Wide open' : socName(c.side, H, A)}</b><span>${close ? `${c.side === 'd' ? 'Draw' : esc(c.side === 'h' ? H : A)} ` : ''}${pct(c.top)}</span></div>${threeWay(c.p, H, A)}
  ${c.over == null ? '' : `<p class="sub">Over ${L.tot} goals: ${pct(c.over)}. Under: ${pct(1 - c.over)}.</p>`}
  <details data-k="${e.id}s"><summary>Where this comes from</summary><div><p>The sportsbook’s prices with its cut taken out: ${esc(H)} ${ml(L.h)}, draw ${ml(L.d)}, ${esc(A)} ${ml(L.a)}. 90 minutes plus stoppage time.</p><p>Our own goals model is left out. On 14,696 past games it made the forecast worse in every league. So this tells you what is likely, not where the sportsbook is wrong.</p></div></details></article>`;
}
const ml = (x) => (x > 0 ? '+' : '−') + Math.abs(x);
function soccerRecord(bk) {
  const s = summarizeSoccer(bk?.picks || []), wait = (bk?.picks || []).filter((p) => !p.res && !p.off), done = (bk?.picks || []).filter((p) => p.res), n = s.n;
  return `<section class="card"><h2>How accurate is soccer?</h2><p class="answer">${!n ? 'No soccer games graded yet.' : n < ENOUGH ? `Too early to judge: ${n} of ${ENOUGH} games.` : `The likeliest result happened in ${p1(s.w.W / n)} of games.`}</p>
  <div class="tiles">${tile('Results right', n ? p1(s.w.W / n) : '–', n ? `${s.w.W} of ${n}. About 53% is normal` : 'about 53% is normal')}${tile('Over or under right', s.t.W + s.t.L ? p1(s.t.W / (s.t.W + s.t.L)) : '–', s.t.W + s.t.L ? `${s.t.W} of ${s.t.W + s.t.L}. About 59% is normal` : 'about 59% is normal')}${tile('Games waiting', wait.length, 'locked, no final yet')}</div>
  <p>A draw counts as wrong unless a draw was the call. “Normal” is what these same prices did on 14,696 games from 2019 to 2026.</p>
  ${n ? `<details><summary>When it says 60%, is it right 60% of the time?</summary><div><table class="data"><thead><tr><th>It said</th><th>Actually right</th><th>Games</th></tr></thead><tbody>${s.cal.map((b) => `<tr><td>${pct(b.lo)} to ${pct(b.hi)}</td><td>${b.n ? pct(b.hit) : 'None yet'}</td><td>${b.n}</td></tr>`).join('')}</tbody></table></div></details>
  <details><summary>By league</summary><div><table class="data"><tbody>${Object.entries(s.by).map(([k, r]) => `<tr><td>${SOCCER[k]}</td><td>${r.W} of ${r.W + r.L} right</td></tr>`).join('')}</tbody></table></div></details>
  <details open><summary>Latest results</summary><div class="wide"><table class="data"><thead><tr><th>Game</th><th>Call</th><th>Result</th><th>Goals</th></tr></thead><tbody>${done.slice(-30).reverse().map((p) => { const g = gradeSoccer(p); return `<tr><td>${esc(p.a)} ${p.res.as}, ${esc(p.h)} ${p.res.hs}</td><td>${p.pick.w === 'd' ? 'Draw' : esc(p.pick.w === 'h' ? p.h : p.a)} ${pct(Math.max(...p.p))}</td><td>${tagOf(g.w)}</td><td>${tagOf(g.t) || '–'}</td></tr>`; }).join('')}</tbody></table></div></details>` : ''}
  ${wait.length ? `<details${n ? '' : ' open'}><summary>Locked and waiting</summary><div class="wide"><table class="data"><tbody>${wait.map((p) => `<tr><td>${esc(p.a)} at ${esc(p.h)}<br><span class="sub">${SOCCER[p.lg]}</span></td><td>${p.pick.w === 'd' ? 'Draw' : esc(p.pick.w === 'h' ? p.h : p.a)} ${pct(Math.max(...p.p))}</td><td>${esc(new Date(p.ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</td></tr>`).join('')}</tbody></table></div></details>` : ''}</section>
  <section class="card"><h2>Does our model beat the line?</h2><p class="answer">No. It was tested and left out.</p><p>Our goals model picked 51.3% of results. The sportsbook picked 52.8%. Its over/under leans went 5,981-6,255 and would have lost about 5.5% of every dollar bet.</p></section>`;
}

/* ------------------------------------------------------------------ props */
async function fillProps(d) {
  const box = $('div', d), c = S.ctx?.get(d.dataset.props); if (!c || box.dataset.done) return; box.dataset.done = 1;
  if (c.l !== 'nba') { box.innerHTML = footballProps(c); return; }
  box.innerHTML = '<div class="sk"></div><div class="sk"></div>';
  let L = {}, miss = false; try { L = await espn.propLines(c.l, c.e.id, { tries: 1, timeout: 7000 }); } catch { miss = true; }
  if (!box.isConnected) return;
  const part = (S_, t) => {
    const rows = S_.filter((s) => { const a = c.av(s.id, s.name); return !(a && a.p === 0) && (a || s.missed < 3); }).slice(0, 3).map((s) => {
      const ex = extraMissing(S_, s, c.av), ln = L[s.id] ?? null, q = pointsProp(s, ex, ln), a = c.av(s.id, s.name);
      return `<div class="prop"><div><b>${esc(s.name)}</b><span class="tag${q.label.startsWith('M') ? ' lean' : ''}">${q.label}</span></div>
      <p>${ln == null ? `Projection ${f1(q.proj)} points` : q.call === 'Toss-up' ? `Over ${ln} points? <b>Toss-up</b>, ${pct(q.pOver)} chance` : `Over ${ln} points? <b>${q.call}</b>, ${pct(q.pOver)} chance`}</p>
      <p class="sub">${ln == null ? '' : `Projection ${f1(q.proj)}. `}8 games in 10 should land between ${Math.round(q.lo)} and ${Math.round(q.hi)}. Built from ${s.games} games: ${f1(s.ppg)} average, last five ${s.last5.join(', ')}${Math.abs(q.boost) >= 0.2 ? `. ${sign(q.boost)} for who else is in or out (limits −2 and +3)` : ''}.${a ? ` Listed ${esc(a.status.toLowerCase())}, so he may not play.` : ''}</p></div>`;
    });
    return rows.length ? `<h3>${esc(t.name)}</h3>${rows.join('')}` : '';
  };
  const [h, a] = c.m.scorers, html = part(a, c.e.away) + part(h, c.e.home);
  box.innerHTML = html ? `${html}<p class="note">Estimates only. The chance comes from past scoring, not from any proven edge over the prop line.${Object.keys(L).length ? '' : miss ? ' Prop lines didn’t load.' : ' No prop lines posted yet.'}</p>` : '<p>No player has enough games on file yet.</p>';
}
function footballProps({ e }) {
  const rows = (t) => { const n = (t.rec.match(/\d+/g) || []).reduce((x, y) => x + +y, 0); return t.leaders.filter((l) => /passing|rushing|receiving/i.test(l.stat) && l.value > 0 && n).map((l) => `<div class="prop"><div><b>${esc(l.name)}</b><span class="tag">Average only</span></div><p class="sub">${esc(l.title.replace(' Leader', ''))}: ${Math.round(l.value / n)} yards per team game. Season: ${esc(l.text)}.</p></div>`).join(''); };
  const h = rows(e.away) + rows(e.home);
  return h ? `${h}<p class="note">No Yes or No for football props. The model has never been tested on them, so it shows season averages and nothing more. Averages run low for players who missed games.</p>` : '<p>ESPN has no season leaders for this game.</p>';
}

/* ----------------------------------------------------------------- record */
const BE = 0.524;
function recRow(name, r, vig) {
  const n = r.W + r.L, p = n ? r.W / n : null, [lo, hi] = wilson(r.W, n);
  return `<div class="rec"><h3>${name}</h3><span class="big">${r.W}-${r.L}${r.P ? '-' + r.P : ''}</span><span class="sub">${n ? `${pct(p)}, ${sampleLabel(n)}` : 'No results'}</span>
  ${n ? `<div class="rng" role="img" aria-label="True rate is likely between ${pct(lo)} and ${pct(hi)}"><i data-l="${100 * lo}" data-w="${100 * (hi - lo)}"></i>${vig ? `<b data-l="${100 * BE}"></b>` : ''}</div><span class="sub" data-span>True rate is likely between ${pct(lo)} and ${pct(hi)}</span>` : ''}</div>`;
}
const place = () => main.querySelectorAll('[data-l]').forEach((x) => { x.style.left = x.dataset.l + '%'; if (x.dataset.w) x.style.width = x.dataset.w + '%'; }), spans = () => main.querySelectorAll('[data-span]').forEach((x) => { x.style.gridColumn = '1/-1'; });

const tile = (k, v, t) => `<div class="tile"><small>${k}</small><b>${v}</b><small>${t}</small></div>`, ENOUGH = 250;
const p1 = (x) => (100 * x).toFixed(1) + '%';
// The one-line answer. "Better" needs 250+ games and the whole 95% range on one side of zero.
const against = (v, g, who) => (!v ? 'No games graded yet.' : v.n < ENOUGH ? `Too early to judge: ${v.n} of ${ENOUGH} games.` : g.hi < 0 ? `${who} has been more accurate than the sportsbook so far.` : g.lo > 0 ? `${who} has been less accurate than the sportsbook so far.` : `${who} is tied with the sportsbook so far.`);
async function showRecord() {
  clearTimeout(S.timer); const seq = ++S.seq; main.innerHTML = skeleton(); delete once['picks.json']; delete once['blend.json']; delete once['soccer.json'];
  const [bk, bt, bl, sc] = await Promise.allSettled([load('picks.json'), load('backtest.json'), load('blend.json'), S.rec === 'soc' ? load('soccer.json') : null]); if (seq !== S.seq) return;
  const all = bk.value?.picks || [], ps = all.filter((p) => S.rec === 'all' || p.l === S.rec), s = summarize(ps), wait = ps.filter((p) => !p.res), v = s.vs;
  const upd = bk.value?.updated ? Date.parse(bk.value.updated) : null, late = !upd || Date.now() - upd > 3 * 3600000, day = (bk.value?.runs || []).filter((t) => t > Date.now() / 60000 - 1440).length;
  const mins = upd ? Math.max(0, Math.round((Date.now() - upd) / 60000)) : 0, ago = mins < 90 ? `${mins} min ago` : mins < 2880 ? `${Math.round(mins / 60)} hours ago` : `${Math.round(mins / 1440)} days ago`;
  let h = `<p id="live" class="${late ? 'late' : 'on'}">${upd ? `${late ? 'Recorder is late' : 'Recording 24/7'}. Last report ${ago}` : 'No report on file yet'}</p>
  <div class="row" role="group" aria-label="League">${[['all', 'All'], ...Object.entries(LEAGUES).map(([k, c]) => [k, c.name]), ['soc', 'Soccer']].map(([k, n]) => `<button class="chip" data-rec="${k}" aria-pressed="${k === S.rec}">${n}</button>`).join('')}</div>`;
  if (S.rec === 'soc') { main.innerHTML = h + (sc.status === 'rejected' ? '<div class="card msg"><p><b>No soccer record yet.</b></p><p>It starts with the next hourly report.</p><button class="chip" data-retry>Try again</button></div>' : soccerRecord(sc.value)); place(); return; }
  if (bk.status === 'rejected') h += '<div class="card msg"><p><b>The record didn’t load.</b></p><button class="chip" data-retry>Try again</button></div>';
  else {
    h += `<section class="card"><h2>How accurate is it?</h2><p class="answer">${against(v, v?.gapFc, 'The forecast')}</p>
    <div class="tiles">${tile('Winners right', s.w.W + s.w.L ? p1(s.w.W / (s.w.W + s.w.L)) : '–', v ? `sportsbook ${p1(v.accBook)}` : 'none graded yet')}${tile('Games graded', s.n, `${wait.length} locked and waiting`)}${tile('Reports, last 24 hours', day || (upd && !late ? 1 : 0), 'of 24')}</div>
    ${v ? `<table class="data"><thead><tr><th>${v.n} games with a line</th><th>Winners</th><th>Brier</th></tr></thead><tbody>${[['Forecast', v.accFc, v.fc], ['Model on its own', v.accModel, v.model], ['Sportsbook', v.accBook, v.book]].map(([n, a, b]) => `<tr><td>${n}</td><td>${p1(a)}</td><td>${b.toFixed(3)}</td></tr>`).join('')}</tbody></table><p class="sub">Brier score measures how honest the percentages are. Lower is better, a coin flip is 0.250.</p>
    <details><summary>When it says 70%, is it right 70% of the time?</summary><div>${calTable(s.cal)}</div></details>` : ''}
    ${s.n ? `<details><summary>Latest results</summary><div class="wide"><table class="data"><thead><tr><th>Game</th><th>Winner</th><th>Spread lean</th><th>Total lean</th></tr></thead><tbody>${ps.filter((p) => p.res).slice(-25).reverse().map((p) => { const g = gradePick(p); return `<tr><td>${esc(p.a)} ${p.res.as}, ${esc(p.h)} ${p.res.hs}</td><td>${tagOf(g.w)}</td><td>${tagOf(g.s) || '–'}</td><td>${tagOf(g.t) || '–'}</td></tr>`; }).join('')}</tbody></table></div></details>` : ''}
    ${wait.length ? `<details${s.n ? '' : ' open'}><summary>Locked and waiting</summary><div class="wide"><table class="data"><tbody>${wait.map((p) => { const f = p.fc?.p ?? p.model.p; return `<tr><td>${esc(p.a)} at ${esc(p.h)}</td><td>${esc(p.pick.w === 'h' ? p.h : p.a)} ${pct(p.pick.w === 'h' ? f : 1 - f)}</td><td>${esc(new Date(p.ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</td></tr>`; }).join('')}</tbody></table></div></details>` : ''}
    <p class="sub">A job on GitHub runs every hour with nobody watching. It locks each pick before the game, grades the final, and every change is a public commit.${S.rec === 'all' ? ' Soccer has three possible results, so it is counted on its own tab and not in these numbers.' : ''}</p></section>`;
    h += propRecord(ps);
    h += `<section class="card"><h2>Does our model beat the line?</h2><p class="answer">${v && v.n >= ENOUGH && v.gapModel.hi < 0 ? 'Our model has been more accurate than the sportsbook so far. That is not yet proof of profit.' : 'No proven edge. Do not bet real money on this.'}</p><p>These leans are a test, not picks. 52.4% wins is needed to break even.</p>
    ${recRow('Spreads', s.s, 1)}${recRow('Totals', s.t, 1)}${recRow('Bad-weather Unders', s.trial, 1)}
    ${s.clv.s || s.clv.t ? `<p class="sub">After a lean was locked, the line moved its way by ${[s.clv.s ? `${sign(s.clv.s.avg)} points on spreads (${s.clv.s.n})` : '', s.clv.t ? `${sign(s.clv.t.avg)} points on totals (${s.clv.t.n})` : ''].filter(Boolean).join(' and ')}. Staying above zero over ${ENOUGH}+ games would be the first real sign of an edge.</p>` : ''}
    ${learned(bl.value)}${factorRecord(ps)}</section>`;
  }
  if (bt.value) h += past(bt.value);
  main.innerHTML = h; place(); spans();
}
function learned(b) {
  const L = Object.entries(b?.leagues || {}).filter(([k]) => S.rec === 'all' || S.rec === k); if (!L.length) return '';
  return `<details><summary>What the hourly learning has found</summary><div><p>Every hour the job replays this season and asks how far the forecast should move from the sportsbook toward the model.</p><div class="wide"><table class="data"><thead><tr><th>League</th><th>Say given to the model</th><th>Brier: line</th><th>Model</th><th>Forecast</th></tr></thead><tbody>${L.map(([k, x]) => `<tr><td>${LEAGUES[k].name}<br><span class="sub">${x.n} games</span></td><td>${p1(x.w)}</td><td>${x.line.toFixed(3)}</td><td>${x.model.toFixed(3)}</td><td>${x.forecast.toFixed(3)}</td></tr>`).join('')}</tbody></table></div><p class="sub">Zero means the model has added nothing the sportsbook did not already know. The replay knows who really played, which helps the model a little.</p></div></details>`;
}
function propRecord(ps) {
  const head = '<section class="card" id="props"><h2>Is it right on player props?</h2>';
  if (S.rec === 'nfl' || S.rec === 'cfb') return `${head}<p>Only NBA points props are graded. Football props show season averages with no Yes or No, so there is nothing to mark right or wrong.</p></section>`;
  const r = gradeProps(ps), a = r.all, n = a.W + a.L, [lo, hi] = wilson(a.W, n), calls = r.wait.filter((x) => x.side);
  const say = !n ? 'No prop calls graded yet.' : n < ENOUGH ? `Too early to judge: ${n} of ${ENOUGH} calls.` : lo > BE ? 'Ahead of break-even so far. That is not yet proof of profit.' : hi < BE ? 'No. It is losing on player props so far.' : 'No proven edge on player props.';
  const bet = ({ q, side }) => (side ? `${side === 'over' ? 'Over' : 'Under'} ${q.ln}` : `Toss-up at ${q.ln}`), who = ({ p, q }) => `${esc(q.n)}<br><span class="sub">${esc(p.a)} at ${esc(p.h)}</span>`;
  const tbl = (h, rows) => `<div class="wide"><table class="data"><thead><tr>${h.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  return `${head}<p class="answer">${say}</p>
  <div class="tiles">${tile('Calls right', n ? p1(a.W / n) : '–', n ? `${a.W} of ${n}, needs 52.4%` : 'none graded yet')}${tile('Calls waiting', calls.length, `plus ${r.wait.length - calls.length} toss-ups`)}${tile('Average miss', r.n ? r.missModel.toFixed(1) : '–', r.n ? `points. The line missed by ${r.missLine.toFixed(1)}` : 'points, ours against the line')}</div>
  ${n ? recRow('All calls', a, 1) + recRow('Overs', r.over, 1) + recRow('Unders', r.under, 1) : ''}
  ${r.rows.length ? `<details open><summary>Latest prop results</summary><div>${tbl(['Player', 'Call', 'Scored', 'Result'], r.rows.slice(-30).reverse().map((x) => `<tr><td>${who(x)}</td><td>${bet(x)}</td><td>${x.g === 'out' ? '–' : x.q.y}</td><td>${x.g === 'out' ? 'Did not play' : tagOf(x.g) || '–'}</td></tr>`))}</div></details>` : ''}
  ${calls.length ? `<details${r.rows.length ? '' : ' open'}><summary>Prop calls waiting on a final</summary><div>${tbl(['Player', 'Call', 'Chance', 'We project'], calls.map((x) => `<tr><td>${who(x)}</td><td>${bet(x)}</td><td>${pct(Math.max(x.q.p, 1 - x.q.p))}</td><td>${f1(x.q.x)}</td></tr>`))}</div></details>` : ''}
  <p class="sub">NBA points only, up to three top scorers a team, once a line is posted. Toss-ups and players who sat out don’t count as right or wrong${r.toss || r.out ? ` (${r.toss} toss-up${r.toss === 1 ? '' : 's'}, ${r.out} sat out so far)` : ''}. Break-even assumes −110 prices.</p></section>`;
}
function factorRecord(ps) {
  const F = gradeFactors(ps), st = gradeStatuses(ps), all = ['nba:scorers', 'nba:b2b', 'nba:trade', 'nfl:qb', 'nfl:regulars', 'nfl:wind', 'nfl:wet', 'cfb:qb'].filter((k) => S.rec === 'all' || k.startsWith(S.rec));
  return `<details><summary>Is each adjustment helping?</summary><div><p>For every graded game an adjustment touched: was the projection closer with it than without it?</p><div class="wide"><table class="data"><thead><tr><th>Adjustment</th><th>Closer with it</th><th>Verdict</th></tr></thead><tbody>${all.map((k) => { const g = F[k], [l, f] = k.split(':'); return `<tr><td>${FACTOR_NAMES[f]}<br><span class="sub">${LEAGUES[l].name}</span></td><td>${g ? `${g.helped} of ${g.n}` : 'None yet'}</td><td>${verdict(g)}</td></tr>`; }).join('')}</tbody></table></div><p class="sub">Unproven until ${NEED} graded games and a clear result either way.</p></div></details>
  ${st.length ? `<details><summary>Do listed players play?</summary><div><div class="wide"><table class="data"><thead><tr><th>Status</th><th>Model assumed</th><th>Really played</th><th>Players</th></tr></thead><tbody>${st.map((x) => `<tr><td>${LEAGUES[x.league].name}, ${esc(x.status.toLowerCase())}</td><td>${pct(x.assumed)}</td><td>${pct(x.played)}</td><td>${x.n}</td></tr>`).join('')}</tbody></table></div><p class="sub">The NBA numbers are guesses until this table says otherwise.</p></div></details>` : ''}`;
}
const calTable = (c) => `<table class="data"><thead><tr><th>It said</th><th>Actually right</th><th>Games</th></tr></thead><tbody>${c.map((b) => `<tr><td>${pct(b.lo)} to ${pct(b.lo + 0.1)}</td><td>${b.n ? pct(b.hit) : 'None yet'}</td><td>${b.n}</td></tr>`).join('')}</tbody></table>`;

function past(b) {
  const wl = (x) => (x && x.w + x.l ? `${x.w}-${x.l}<br><span class="sub">${p1(x.pct)}</span>` : '–'), row = (n, t, v) => `<tr><td>${n}<br><span class="sub">${t}</span></td><td>${p1(v.modelWinner)}</td><td>${p1(v.marketWinner)}</td><td>${wl(v.spread.all)}</td><td>${wl(v.total.all)}</td></tr>`;
  const rows = ['nfl', 'cfb', 'nba'].filter((k) => S.rec === 'all' || S.rec === k).flatMap((k) => [b.history?.[k]?.vsMarket && row(LEAGUES[k].name, esc(b.history[k].seasons || 'past seasons'), b.history[k].vsMarket), b.season?.[k]?.vsMarket && row(LEAGUES[k].name, 'this season, replayed', b.season[k].vsMarket)]).filter(Boolean).join('');
  return rows ? `<section class="card"><h2>Our model on old games</h2><p>The sportsbook picks winners better, and spreads and totals land near a coin flip.</p><details><summary>See the numbers</summary><div class="wide"><table class="data"><thead><tr><th>League</th><th>Winners, model</th><th>Winners, book</th><th>Spreads</th><th>Totals</th></tr></thead><tbody>${rows}</tbody></table></div><p class="sub">Each game used only earlier results. The model gets help here that live picks don’t: it knows who really played. Not part of the live record.</p></details></section>` : '';
}

/* ----------------------------------------------------------------- method */
function showMethod() {
  clearTimeout(S.timer); S.seq++;
  main.innerHTML = `<div class="prose"><h2>How a forecast is made</h2><p>It starts from the sportsbook’s line, because the sportsbook has been at least as accurate as our model in every league.</p><p>Our own model then gets a say only if it has earned one. Every hour a job replays the season and works out how much moving toward the model would have helped. Right now that is close to zero.</p><p>The model itself rates each team’s offense and defense from this season’s scores, then adjusts for injuries, rest, trades and NFL weather. Open “Why the model says that” on any game to see each step.</p>
  <h2>Why there are no spread or total picks</h2><p>On past seasons they won about half the time, and 52.4% is needed at standard −110 prices. The leans are still locked and graded on the Record page. If they beat the closing line over 250+ games, that changes.</p><p>Doubling down after losses does not change the odds. It only changes how fast the money can run out.</p>
  <h2>Why soccer is different</h2><p>Soccer games can end in a draw, so each one gets three chances instead of two. They are the sportsbook’s prices with its cut taken out. We built our own goals model and tested it on 14,696 games in six leagues. It made the forecast worse in all six, so it is not used.</p>
  <h2>How grading works</h2><p>A job on GitHub runs every hour, day and night. It saves each forecast before the game starts, after which it can’t change, and grades it from the final score. Every change is public in the site’s GitHub history.</p><p class="sub">An older version was reported at 5-3 on winners, 2-6 on spreads and 3-5 on totals over Christmas 2026. Those picks are not on file, so they are not verified or counted.</p></div>
  <details class="card"><summary>Everything that was tested</summary><p class="sub">Each idea was fitted on older seasons and had to work again on newer ones.</p><div id="tests"><div class="sk"></div><div class="sk"></div></div></details>
  <p class="sub ver">Version ${MODEL_VERSION}</p>`;
  load('factors.json').then((F) => {
    const box = $('#tests'); if (!box) return; const t = (rows) => `<div class="wide"><table class="data"><tbody>${rows.map((x) => `<tr><td><b>${esc(x.name)}</b><br><span class="sub">${esc(x.league)}</span></td><td>${esc(x.text)}</td></tr>`).join('')}</tbody></table></div>`;
    box.innerHTML = `<h3>In the model</h3>${t(F.in)}<h3>Left out: no reliable signal</h3>${t(F.out)}<h3>Left out: could not be tested</h3>${t(F.untested)}`;
  }).catch(() => { const box = $('#tests'); if (box) box.innerHTML = '<div class="card msg"><p>The test results didn’t load.</p></div>'; });
}

/* ----------------------------------------------------------------- wiring */
const route = () => ({ '#record': 'record', '#method': 'method' })[location.hash] || 'picks';
function go() { const r = route(); document.querySelectorAll('.tabs a').forEach((a) => (a.hash.slice(1) === r ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))); ({ picks: showPicks, record: showRecord, method: showMethod })[r](); }
main.addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.league) { S.league = b.dataset.league; showPicks().then(() => $(`[data-league=${S.league}]`)?.focus({ preventScroll: true })); }
  else if (b.dataset.day) { S.day = +b.dataset.day; showPicks(); }
  else if (b.dataset.rec) { S.rec = b.dataset.rec; showRecord(); }
  else if ('retry' in b.dataset) go();
});
main.addEventListener('toggle', (ev) => { const d = ev.target; if (!d.dataset?.k) return; d.open ? S.open.add(d.dataset.k) : S.open.delete(d.dataset.k); if (d.open && d.dataset.props) fillProps(d); }, true);
addEventListener('hashchange', () => { go(); scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && route() === 'picks' && S.ctx) showPicks(true); });
go();
