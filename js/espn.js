// ESPN public feeds: fetching (timeout, retry) and parsing. No keys, no logins.
// Works in the browser and in Node, so the site and the daily job read the
// feeds the same way.

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/';
const CORE = 'https://sports.core.api.espn.com/v2/sports/';
const PATH = { nba: 'basketball/nba', nfl: 'football/nfl', cfb: 'football/college-football' };
const corePath = (l) => PATH[l].replace('/', '/leagues/');

export async function getJSON(url, { tries = 3, timeout = 10000, who = 'ESPN' } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (r.ok) return await r.json();
      last = new Error(who + ' answered ' + r.status); last.status = r.status;
      if (r.status < 500 && r.status !== 429) break;           // 4xx will not fix itself
    } catch (e) { last = e.name === 'AbortError' ? new Error(who + ' took too long to answer') : e; }
    finally { clearTimeout(t); }
    if (i < tries - 1) await new Promise((ok) => setTimeout(ok, 500 * 2 ** i));
  }
  throw last;
}

export const ymd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d).replaceAll('-', '');

const scoreboardDay = (l, date, opt) =>
  getJSON(`${SITE}${PATH[l]}/scoreboard?dates=${date}&limit=300${l === 'cfb' ? '&groups=80' : ''}`, opt).then((j) => (j.events || []).map(parseEvent).filter(Boolean));
// ESPN answers 400 ("Failed to get events endpoint") for date ranges
// (dates=YYYYMMDD-YYYYMMDD) as of Dec 2026, while single days work. That
// broke every hourly update run: ingest and publish both asked for ranges,
// so no picks were ever saved. Fan a range out into one call per day.
export async function scoreboard(l, dates, opt) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{4})(\d{2})(\d{2})$/.exec(dates || '');
  if (!m) return scoreboardDay(l, dates, opt);
  const day = 86400000, from = Date.UTC(+m[1], +m[2] - 1, +m[3]), to = Date.UTC(+m[4], +m[5] - 1, +m[6]);
  const days = [];
  for (let t = from; t <= to && days.length < 31; t += day) days.push(new Date(t).toISOString().slice(0, 10).replaceAll('-', ''));
  // One bad day must not sink the whole range: keep every day that answered,
  // and only fail when every day failed.
  const settled = await Promise.allSettled(days.map((d) => scoreboardDay(l, d, opt)));
  const ok = settled.filter((r) => r.status === 'fulfilled');
  if (!ok.length) throw settled[0].reason;
  const all = ok.flatMap((r) => r.value);
  return [...new Map(all.map((e) => [e.id, e])).values()].sort((a, b) => a.ms - b.ms);
}
// Soccer: one call per competition. A competition that fails is skipped; only
// all of them failing is an error. Returns the events and what was skipped.
export async function soccerBoard(leagues, date, opt) {
  const R = await Promise.allSettled(leagues.map((lg) => getJSON(`${SITE}soccer/${lg}/scoreboard?dates=${date}&limit=100`, opt).then((j) => (j.events || []).map((e) => parseSoccer(e, lg)).filter(Boolean))));
  if (R.every((r) => r.status === 'rejected')) throw R[0].reason;
  return { evs: R.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])), failed: leagues.filter((_, i) => R[i].status === 'rejected') };
}
export const injuries = (l, opt) => getJSON(`${SITE}${PATH[l]}/injuries`, opt).then(parseInjuries);
export const summary = (l, id, opt) => getJSON(`${SITE}${PATH[l]}/summary?event=${id}`, opt);
export const closingOdds = (l, id, opt) => getJSON(`${CORE}${corePath(l)}/events/${id}/competitions/${id}/odds/100`, opt).then(parseCoreOdds);
export const propLines = (l, id, opt) => getJSON(`${CORE}${corePath(l)}/events/${id}/competitions/${id}/odds/100/propBets?limit=100`, opt).then(parseProps);

const num = (v) => { if (v == null || v === '') return null; if (/^even$/i.test(v)) return 100; const n = Number(String(v).replace(/^[ou+]/i, '')); return Number.isFinite(n) ? n : null; };

export function parseEvent(e) {
  const c = e?.competitions?.[0]; if (!c) return null;
  const H = c.competitors?.find((x) => x.homeAway === 'home'), A = c.competitors?.find((x) => x.homeAway === 'away');
  if (!H?.team || !A?.team) return null;
  const st = c.status?.type || e.status?.type || {};
  const team = (x) => ({
    id: String(x.team.id), abbr: x.team.abbreviation || x.team.shortDisplayName || '?', name: x.team.displayName || x.team.name || '', logo: x.team.logoDark || x.team.logo || '',
    score: num(x.score), rec: x.records?.find((r) => r.type === 'total' || r.name === 'overall')?.summary || '',
    rank: x.curatedRank?.current > 0 && x.curatedRank.current <= 25 ? x.curatedRank.current : null,
    leaders: (x.leaders || []).map((l) => ({ stat: l.name, title: l.displayName, value: l.leaders?.[0]?.value, text: l.leaders?.[0]?.displayValue, id: String(l.leaders?.[0]?.athlete?.id || ''), name: l.leaders?.[0]?.athlete?.displayName })).filter((l) => l.name),
  });
  return {
    id: String(e.id), ms: Date.parse(e.date), n: c.neutralSite ? 1 : 0, indoor: !!c.venue?.indoor, type: e.season?.type ?? null,
    state: st.state || 'pre', done: !!st.completed, status: st.shortDetail || st.description || '', off: /postponed|canceled|cancelled/i.test(st.name || st.description || ''),
    home: team(H), away: team(A), line: parseOdds(c.odds), note: c.notes?.[0]?.headline || '',
  };
}

// Home-perspective spread. ESPN's own `spread` is already home-perspective, but
// the per-side line is explicit, so prefer it and fall back to `spread`.
export function parseOdds(odds) {
  const o = (odds || []).find((x) => x && (x.overUnder != null || x.spread != null || x.pointSpread)); if (!o) return null;
  const ln = {
    sp: num(o.pointSpread?.home?.close?.line) ?? num(o.spread), tot: num(o.total?.over?.close?.line) ?? num(o.overUnder),
    hml: num(o.moneyline?.home?.close?.odds) ?? num(o.homeTeamOdds?.moneyLine), aml: num(o.moneyline?.away?.close?.odds) ?? num(o.awayTeamOdds?.moneyLine),
    book: o.provider?.displayName || o.provider?.name || 'Sportsbook',
  };
  return ln.sp == null && ln.tot == null && ln.hml == null ? null : ln;
}
export function parseSoccer(e, lg) {
  const x = parseEvent(e); if (!x) return null;
  const o = (e.competitions[0].odds || []).find((q) => q && (q.drawOdds || q.moneyline?.draw)), ml = (k, old) => num(o?.moneyline?.[k]?.close?.odds) ?? num(o?.[old]?.moneyLine);
  const line = o ? { h: ml('home', 'homeTeamOdds'), d: ml('draw', 'drawOdds'), a: ml('away', 'awayTeamOdds'), tot: num(o.total?.over?.close?.line) ?? num(o.overUnder), o: num(o.total?.over?.close?.odds) ?? num(o.overOdds), u: num(o.total?.under?.close?.odds) ?? num(o.underOdds) } : null;
  const name = e.competitions[0].status?.type?.name || e.status?.type?.name || '';
  return { ...x, lg, off: x.off || /abandon|suspend|forfeit/i.test(name), line };
}
export function parseCoreOdds(o) {
  return { sp: num(o.homeTeamOdds?.close?.pointSpread?.american) ?? num(o.spread), tot: num(o.close?.total?.american) ?? num(o.overUnder) };
}

// ESPN's injury entries carry no athlete id field; it only appears in links.
export function parseInjuries(j) {
  const out = [];
  for (const t of j.injuries || []) for (const i of t.injuries || []) {
    const a = i.athlete || {}, href = (a.links || []).map((l) => l.href).find((h) => /\/id\/\d+/.test(h || '')) || a.headshot?.href || '';
    out.push({ team: String(t.id), id: (href.match(/\/id\/(\d+)/) || href.match(/\/(\d+)\.png/) || [])[1] || String(a.id || ''), name: a.displayName || '', pos: a.position?.abbreviation || '', status: i.status || '', since: i.date || null, back: i.details?.returnDate || null });
  }
  return out;
}

// Points lines. ESPN lists each line twice (over price, under price) without
// saying which is which, so only the number is used, never the price.
export function parseProps(j) {
  const out = {};
  for (const p of j.items || []) {
    const id = (p.athlete?.$ref || '').match(/athletes\/(\d+)/)?.[1], v = num(p.current?.target?.value ?? p.odds?.total?.value);
    if (id && v != null && p.type?.name === 'Total Points' && !(id in out)) out[id] = v;
  }
  return out;
}

// NBA box score -> [[id, pts, id, pts...] home, [...] away] for players who played.
export function parseBox(sum, homeId, names) {
  const r = [[], []]; let any = false;
  for (const t of sum.boxscore?.players || []) {
    const s = t.statistics?.[0], mi = s?.keys?.indexOf('minutes'), pi = s?.keys?.indexOf('points'); if (!s || mi < 0 || pi < 0) continue;
    for (const a of s.athletes || []) if (!a.didNotPlay && Number(a.stats?.[mi]) > 0) { r[String(t.team?.id) === homeId ? 0 : 1].push(String(a.athlete.id), Number(a.stats[pi]) || 0); if (names) names[a.athlete.id] = a.athlete.displayName; any = true; }
  }
  return any ? r : null;
}
// NFL: the passer with the most attempts for each side.
export function parseQB(sum, homeId) {
  const r = [null, null];
  for (const t of sum.boxscore?.players || []) {
    const s = t.statistics?.find((x) => x.name === 'passing'); if (!s) continue;
    const ci = Math.max(0, (s.keys || []).findIndex((k) => /completions\/passingAttempts/i.test(k)));
    const best = (s.athletes || []).map((a) => [Number(String(a.stats?.[ci] || '').split('/')[1]) || 0, a.athlete?.displayName]).sort((x, y) => y[0] - x[0])[0];
    if (best) r[String(t.team?.id) === homeId ? 0 : 1] = best[1];
  }
  return r[0] || r[1] ? r : null;
}
