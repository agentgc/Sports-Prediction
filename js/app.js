import { LEAGUES, MODEL_VERSION, unpack, fitRatings, predict, makePicks, pointsProp, gradePick, summarize, wilson, sampleLabel } from './model.js';
import * as espn from './espn.js';
import { availability, extraMissing } from './inputs.js';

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
  main.innerHTML = `<div class="row" role="group" aria-label="League">${Object.entries(LEAGUES).map(([k, c]) => `<button class="chip" data-league="${k}" aria-pressed="${k === S.league}">${c.name}</button>`).join('')}</div>
  <div class="row" role="group" aria-label="Day">${days}</div><p class="status" id="st" role="status">Loading games…</p><div id="games" aria-busy="true">${skeleton()}</div>`;
}

async function showPicks(quiet) {
  clearTimeout(S.timer); const seq = ++S.seq, l = S.league, key = `${l}:${espn.ymd(new Date(Date.now() + S.day * DAY))}`;
  if (!quiet) picksShell();
  const st = $('#st'), box = $('#games'), live = () => seq === S.seq && box?.isConnected;
  const cached = mem.get(key); let evs, stale = null;
  const [evR, histR, injR, bookR] = await Promise.allSettled([espn.scoreboard(l, key.split(':')[1]), history(l), l === 'cfb' ? [] : espn.injuries(l), load('picks.json')]);
  if (!live()) return;
  if (evR.status === 'fulfilled') { evs = evR.value; mem.set(key, { at: Date.now(), evs }); } else if (cached) { evs = cached.evs; stale = cached.at; }
  if (!evs) {
    if (quiet) { st.textContent = 'Could not refresh. Showing the last update.'; schedule([]); return; }
    box.innerHTML = `<div class="card msg"><p><b>Games didn’t load.</b></p><p>${esc(navigator.onLine === false ? 'You look offline.' : evR.reason?.message || 'ESPN did not answer')}. Check your connection, then try again.</p><button class="chip" data-retry>Try again</button></div>`;
    st.textContent = ''; box.setAttribute('aria-busy', 'false'); return;
  }
  const H = histR.value, inj = injR.value || [], locked = new Map((bookR.value?.picks || []).map((p) => [p.id, p])), notes = [];
  if (stale) notes.push(`ESPN isn’t answering. Showing games saved at ${new Date(stale).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.`);
  if (!H) notes.push('Season results didn’t load, so there are no picks right now.');
  else if (H.behind) notes.push('Season results are out of date, so picks are weaker than usual.');
  if (injR.status === 'rejected') notes.push('Injury report didn’t load. Picks ignore injuries for now.');
  st.innerHTML = notes.length ? notes.map((n) => `<span class="note">${esc(n)}</span>`).join('<br>') : `Updated ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. Lines are ESPN’s DraftKings feed.`;
  const order = { in: 0, pre: 1, post: 2 }; evs.sort((a, b) => order[a.state] - order[b.state] || a.ms - b.ms);
  const R = H && fitRatings(H.games, LEAGUES[l], Date.now());
  S.ctx = new Map();
  if (!evs.length) box.innerHTML = `<div class="card msg"><p><b>No ${esc(LEAGUES[l].name)} games on this day.</b></p><p>Pick another day above.</p></div>`;
  else box.innerHTML = evs.map((e) => { try { return card(l, e, H, R, inj, locked.get(e.id)); } catch (x) { console.error(x); return `<div class="card">${teams(e)}<p class="note">This game’s pick couldn’t be worked out.</p></div>`; } }).join('');
  box.setAttribute('aria-busy', 'false');
  box.querySelectorAll('details[data-k]').forEach((d) => { if (S.open.has(d.dataset.k)) d.open = true; });
  schedule(evs);
}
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

function card(l, e, H, R, inj, lock) {
  if (!H || !R.idx.has(e.home.id) || !R.idx.has(e.away.id) || e.off) return `<article class="card game">${teams(e)}${H && !e.off ? '<p class="sub">No pick: not enough results on file for one of these teams.</p>' : ''}</article>`;
  if (e.state !== 'pre') return `<article class="card game">${teams(e)}${lock ? lockedTable(e, lock) : '<p class="sub">No pick was locked before this game started, so nothing is graded.</p>'}</article>`;
  const av = availability(inj, e.ms), m = predict(l, H.games, R, { h: e.home.id, a: e.away.id, n: e.n, ms: e.ms }, av, H.names), pk = makePicks(l, m, e.line), cfg = LEAGUES[l];
  S.ctx.set(e.id, { l, e, m, av });
  const nm = (s) => (s === 'h' ? e.home : e.away).abbr, tag = (x) => `<span class="tag ${x === 'Lean' || x === 'Favored' ? 'lean' : x === 'Big gap' ? 'big' : ''}">${x}</span>`;
  const none = '<td><small>No line yet</small></td><td></td>';
  const rows = `<tr><th scope="row">Winner</th><td><strong>${esc(nm(pk.w.side))}</strong><small>Model ${pct(pk.w.p)}${pk.w.mkt != null ? `, sportsbook ${pct(pk.w.side === 'h' ? pk.w.mkt : 1 - pk.w.mkt)}` : ''}</small></td><td>${tag(pk.w.label)}</td></tr>
  <tr><th scope="row">Spread</th>${e.line?.sp == null ? none : pk.s ? `<td><strong>${esc(nm(pk.s.side))} ${line(pk.s.side === 'h' ? e.line.sp : -e.line.sp)}</strong><small>Model has ${esc(e.home.abbr)} ${line(-Math.round(m.margin * 10) / 10)}</small></td><td>${tag(pk.s.label)}</td>` : '<td><small>Model matches the line</small></td><td></td>'}</tr>
  <tr><th scope="row">Total</th>${e.line?.tot == null ? none : pk.t ? `<td><strong>${pk.t.side === 'o' ? 'Over' : 'Under'} ${e.line.tot}</strong><small>Model has ${f1(m.total)}</small></td><td>${tag(pk.t.label)}</td>` : '<td><small>Model matches the line</small></td><td></td>'}</tr>`;
  const big = pk.s?.label === 'Big gap' || pk.t?.label === 'Big gap';
  return `<article class="card game">${teams(e, m)}<table class="pk"><tbody>${rows}</tbody></table>
  ${big ? '<p class="note">Big gap from the sportsbook. That usually means the model is missing news, not that it found something.</p>' : ''}${m.thin ? '<p class="note">Few games on file for one team. Treat this as a rough guess.</p>' : ''}
  <details data-k="${e.id}w"><summary>Why these numbers</summary><div>${why(l, e, m, cfg)}</div></details>
  <details data-k="${e.id}p" data-props="${e.id}"><summary>Player props</summary><div></div></details></article>`;
}

function why(l, e, m, cfg) {
  const b = m.base, side = (t, x) => {
    if (!x.items.length) return `<li>${esc(t.abbr)}: no change</li>`;
    const moved = Math.abs(x.margin) >= 0.05 || Math.abs(x.total) >= 0.05;
    return `<li>${esc(t.abbr)}: ${moved ? `${sign(x.margin)} to their margin, ${sign(x.total)} to the total` : 'no real change'}${x.capped ? ' (capped)' : ''}<ul>${x.items.map((i) => `<li>${esc(i.name)}, ${esc(i.status.toLowerCase())}${i.ppg ? `, ${f1(i.ppg)} points a game` : ''}. Part of ${pct(i.share)} of the team’s recent games.</li>`).join('')}</ul></li>`;
  };
  return `<p>From results alone: ${esc((b.margin >= 0 ? e.home : e.away).abbr)} by ${f1(Math.abs(b.margin))}, total ${f1(b.total)}. ${e.n ? 'Neutral site, no home bump.' : `Includes ${cfg.hfa} points for home.`}</p>
  ${l === 'cfb' ? '<p>No injury adjustment for college. ESPN’s college injury list is too thin to trust.</p>' : `<p>${l === 'nba' ? 'Scorers' : 'Starting quarterbacks'} who are out or coming back:</p><ul>${side(e.away, m.adj.away)}${side(e.home, m.adj.home)}</ul>`}
  ${l === 'nba' ? `<p class="sub">A missing scorer takes ${pct(cfg.marginShare)} of his average off the margin and ${pct(cfg.totalShare)} off the total, because teammates pick up most of the shots. Limit per team: ${cfg.capMargin} on margin, ${cfg.capTotal} on total. Games he already missed count less.</p>` : l === 'nfl' ? `<p class="sub">A starting quarterback out is worth up to ${cfg.qbMargin} points of margin and ${cfg.qbTotal} of total. Other injuries are not counted.</p>` : ''}`;
}

function lockedTable(e, p) {
  const nm = (s) => (s === 'h' ? p.h : p.a), done = e.done && e.home.score != null, g = done ? gradePick({ ...p, res: { hs: e.home.score, as: e.away.score } }) : {};
  const res = (x) => (!done || !x ? '' : `<span class="tag ${x.toLowerCase()}">${{ W: 'Won', L: 'Lost', P: 'Push' }[x]}</span>`);
  return `<table class="pk"><tbody><tr><th scope="row">Winner</th><td><strong>${esc(nm(p.pick.w))}</strong></td><td>${res(g.w)}</td></tr>
  ${p.pick.s ? `<tr><th scope="row">Spread</th><td><strong>${esc(nm(p.pick.s))} ${line(p.pick.s === 'h' ? p.line.sp : -p.line.sp)}</strong></td><td>${res(g.s)}</td></tr>` : ''}${p.pick.t ? `<tr><th scope="row">Total</th><td><strong>${p.pick.t === 'o' ? 'Over' : 'Under'} ${p.line.tot}</strong></td><td>${res(g.t)}</td></tr>` : ''}</tbody></table><p class="sub">Locked ${new Date(p.ts).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}, before the game started.</p>`;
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

async function showRecord() {
  clearTimeout(S.timer); const seq = ++S.seq; main.innerHTML = `<h2>Record</h2>${skeleton()}`;
  const [bk, bt] = await Promise.allSettled([load('picks.json'), load('backtest.json')]); if (seq !== S.seq) return;
  const all = bk.value?.picks || [], ps = all.filter((p) => S.rec === 'all' || p.l === S.rec), s = summarize(ps), wait = ps.filter((p) => !p.res).length;
  const started = all.length ? new Date(all[0].ts).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : null;
  let h = `<div class="row" role="group" aria-label="League">${[['all', 'All'], ...Object.entries(LEAGUES).map(([k, c]) => [k, c.name])].map(([k, n]) => `<button class="chip" data-rec="${k}" aria-pressed="${k === S.rec}">${n}</button>`).join('')}</div><h2>Live record</h2>`;
  if (bk.status === 'rejected') h += '<div class="card msg"><p><b>The record didn’t load.</b></p><button class="chip" data-retry>Try again</button></div>';
  else if (!s.n) h += `<div class="card msg"><p><b>No graded picks yet.</b></p><p>${wait ? `${wait} picks are locked and waiting on results.` : 'Picks are locked before each game by a daily job, then graded here. The first ones show up after that job runs.'}</p></div>`;
  else {
    h += `<div class="card">${recRow('Winners', s.w)}${recRow('Spreads', s.s, 1)}${recRow('Totals', s.t, 1)}<p class="sub">Every pick since ${esc(started)}, ${s.n} games graded, ${wait} waiting. Gold mark: 52.4%, what you need to break even at standard −110 prices.</p></div>`;
    h += `<h2>Are the win chances honest?</h2><div class="card">${s.vsMarket ? `<p>Brier score, lower is better: model <b>${s.vsMarket.model.toFixed(3)}</b>, sportsbook <b>${s.vsMarket.market.toFixed(3)}</b>, coin flip 0.250. ${s.vsMarket.n} games, ${sampleLabel(s.vsMarket.n).toLowerCase()}.</p>` : `<p>Brier score, lower is better: model <b>${s.brier.toFixed(3)}</b>, coin flip 0.250.</p>`}${calTable(s.cal)}</div>`;
    const nT = s.over + s.under, lop = nT >= 20 && Math.max(s.over, s.under) / nT > 0.7;
    h += `<h2>Is it leaning one way?</h2><div class="card"><p>${s.over} Over and ${s.under} Under. On average the model’s total is ${Math.abs(s.avgTotGap).toFixed(1)} points ${s.avgTotGap < 0 ? 'below' : 'above'} the line.</p>${lop ? '<p class="note">This is lopsided. The totals are probably biased again.</p>' : ''}</div>`;
    const pr = ps.flatMap((p) => (p.props || []).filter((q) => q.y != null)); 
    if (pr.length) { const c = pr.filter((q) => Math.max(q.p, 1 - q.p) >= 0.56), w = c.filter((q) => (q.p >= 0.5) === (q.y > q.ln)).length; h += `<h2>Player points props</h2><div class="card">${recRow('Yes or No', { W: w, L: c.length - w, P: 0 }, 1)}<p class="sub">NBA points only. Toss-ups are not counted. ${pr.length - c.length} skipped.</p></div>`; }
    h += `<h2>Latest results</h2><div class="card wide"><table class="data"><thead><tr><th>Game</th><th>Winner</th><th>Spread</th><th>Total</th></tr></thead><tbody>${ps.filter((p) => p.res).slice(-25).reverse().map((p) => { const g = gradePick(p), t = (x) => ({ W: 'Won', L: 'Lost', P: 'Push' })[x] || 'No line'; return `<tr><td>${esc(p.a)} ${p.res.as}, ${esc(p.h)} ${p.res.hs}</td><td>${t(g.w)}</td><td>${t(g.s)}</td><td>${t(g.t)}</td></tr>`; }).join('')}</tbody></table></div>`;
  }
  h += `<h2>Old model, Christmas 2026</h2><div class="card"><p>5-3 winners, 2-6 spreads, 3-5 totals.</p><p class="sub">As first reported. Not verified and not counted above. The individual picks are not on file, and the totals record may have been graded wrong.</p></div>`;
  if (bt.value) h += backtest(bt.value);
  main.innerHTML = h; place(); spans();
}
const calTable = (c) => `<table class="data"><thead><tr><th>Model said</th><th>Actually won</th><th>Games</th></tr></thead><tbody>${c.map((b) => `<tr><td>${pct(b.lo)} to ${pct(b.lo + 0.1)}</td><td>${b.n ? pct(b.hit) : 'None yet'}</td><td>${b.n}</td></tr>`).join('')}</tbody></table>`;

function backtest(b) {
  const H = b.history; if (!H) return '';
  const wl = (x) => `${x.w}-${x.l} (${(100 * x.pct).toFixed(1)}%)`, mk = (k) => { const v = H[k].vsMarket; return `<tr><td>${LEAGUES[k].name}<br><span class="sub">${H[k].seasons}</span></td><td>${wl(v.spread.all)}</td><td>${wl(v.total.all)}</td><td>${(100 * v.modelWinner).toFixed(1)}% / ${(100 * v.marketWinner).toFixed(1)}%</td></tr>`; };
  const N = H.nba, live = b.season?.nba?.vsMarket;
  return `<h2>Backtest on past seasons</h2><div class="card"><p>The same model run on old games, using only earlier results. It does know who ended up playing, which helps it a little. Kept separate from the live record.</p>
  <div class="wide"><table class="data"><thead><tr><th>League</th><th>Spreads</th><th>Totals</th><th>Winners, model / sportsbook</th></tr></thead><tbody>${mk('nfl')}${mk('cfb')}${live ? `<tr><td>NBA<br><span class="sub">This season</span></td><td>${wl(live.spread.all)}</td><td>${wl(live.total.all)}</td><td>${(100 * live.modelWinner).toFixed(1)}% / ${(100 * live.marketWinner).toFixed(1)}%</td></tr>` : ''}</tbody></table></div>
  <p class="note">Spreads and totals are coin flips against the closing line. The sportsbook picks winners better than this model does.</p></div>
  <h2>The totals fix</h2><div class="card"><p>NBA, ${N.games.toLocaleString('en-US')} games that were not used to build the fix.</p><div class="wide"><table class="data"><thead><tr><th>Rule for missing scorers</th><th>Totals too low by</th><th>Typical miss</th></tr></thead><tbody>
  ${[['Old: full average, 10 point cap (rebuilt)', N.v1Rebuilt], ['Half of the old rule', N.halfDock], ['New rule', N.model]].map(([n, x]) => `<tr><td>${n}</td><td>${x.totalBias < 0 ? f1(-x.totalBias) + ' points' : `None (${f1(x.totalBias)} high)`}</td><td>${f1(x.totalMiss)} points</td></tr>`).join('')}</tbody></table></div><p class="sub">The new rule removes a bias. It has not been shown to beat the sportsbook.${live ? '' : ' NBA closing lines are still being collected, so there is no NBA test against the sportsbook yet.'}</p></div>`;
}

/* ----------------------------------------------------------------- method */
function showMethod() {
  clearTimeout(S.timer); S.seq++;
  main.innerHTML = `<div class="prose"><h2>How a pick is made</h2><p>Each team gets an offense and a defense rating from this season’s scores. Recent games count more, and who they played is accounted for. The two ratings plus home advantage give a projected score.</p><p>Then NBA scorers and NFL quarterbacks who are out, or coming back, move that number by a small amount. The pick is whichever side of the sportsbook line the projection lands on.</p>
  <h2>What the labels mean</h2><ul><li><b>Toss-up:</b> the model is close to the line or to 50%. It has no opinion.</li><li><b>Lean:</b> the model disagrees with the line. In testing, leans on spreads and totals won about half the time.</li><li><b>Big gap:</b> a large disagreement. Usually the model is missing news.</li><li><b>Favored:</b> winner picks at 68% or higher. These have won about as often as the model says, but the sportsbook knows it too.</li><li><b>Low or Medium confidence:</b> props. There is no High, because nothing here has earned it.</li></ul>
  <h2>What it leaves out</h2><ul><li>Weather, travel, rest days, coaching changes and trades that just happened.</li><li>College injuries, and every NFL injury except the quarterback.</li><li>How bad an injury is. Day-to-day is treated as a 50% chance to play, which is a guess that hasn’t been tested.</li></ul>
  <h2>How grading works</h2><p>A daily job saves each pick before the game starts. After that the pick can’t change. Results are graded against the line that was showing when the pick was locked, and every change is public in the site’s GitHub history.</p><p class="sub">Model version ${MODEL_VERSION}</p></div>`;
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
