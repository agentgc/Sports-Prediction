// NFL snap counts and roster status from nflverse (public GitHub downloads, no
// key). Used by the daily job and by research/, so live and backtest agree.
// Shape: { season, through, names:{id:name}, off:{id:1}, games:{gameId:[[id,pct,...] home,[...] away]} }
//   pct  share of offensive or defensive snaps, 0-100, for everyone who appeared
//   off  1 = the latest roster file does not have him active (reserve list, cut, traded)
// Quarterbacks are left out: the model already counts them separately.
const B = 'https://github.com/nflverse/nflverse-data/releases/download/';
export const URLS = (y) => [`${B}snap_counts/snap_counts_${y}.csv`, `${B}weekly_rosters/roster_weekly_${y}.csv`];
export const TEAM = { ARI: 22, ATL: 1, BAL: 33, BUF: 2, CAR: 29, CHI: 3, CIN: 4, CLE: 5, DAL: 6, DEN: 7, DET: 8, GB: 9, HOU: 34, IND: 11, JAX: 30, KC: 12, LA: 14, LAC: 24, LV: 13, MIA: 15, MIN: 16, NE: 17, NO: 18, NYG: 19, NYJ: 20, PHI: 21, PIT: 23, SEA: 26, SF: 25, TB: 27, TEN: 10, WAS: 28, OAK: 13, SD: 24, STL: 14, LAR: 14, JAC: 30, ARZ: 22, BLT: 33, CLV: 5, HST: 34, SL: 14 };
const POS = new Set(['T', 'G', 'C', 'OL', 'OT', 'OG', 'WR', 'TE', 'RB', 'HB', 'FB', 'DE', 'DT', 'NT', 'DL', 'EDGE', 'LB', 'ILB', 'OLB', 'MLB', 'CB', 'DB', 'S', 'SS', 'FS', 'SAF']);

export function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const h = rows.shift() || []; return rows.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

// games: v2 rows [id, minutes, home, away, ...]. Matched on the two teams and the date.
export function buildSnaps(snapRows, rosterRows, games, season) {
  const key = new Map(), t = (x) => String(TEAM[x] ?? '');
  for (const g of games) { const k = g[2] + '-' + g[3]; if (!key.has(k)) key.set(k, []); key.get(k).push(g); }
  const espn = new Map(), latest = new Map(); let wk = 0;
  for (const r of rosterRows) {
    if (r.pfr_id && r.espn_id) espn.set(r.pfr_id, r.espn_id.replace(/\.0$/, ''));
    wk = Math.max(wk, +r.week || 0);
  }
  const teamWeek = {}; for (const r of rosterRows) teamWeek[r.team] = Math.max(teamWeek[r.team] || 0, +r.week || 0);
  for (const r of rosterRows) if (r.pfr_id && +r.week === teamWeek[r.team] && +r.week >= wk - 2 && (r.status === 'ACT' || r.status === 'INA')) latest.set(r.pfr_id + t(r.team), 1);
  const names = {}, max = {}, team = {}, raw = {};
  for (const r of snapRows) {
    if (!POS.has(r.position) || !r.pfr_player_id) continue;
    const [, , aw, hm] = r.game_id.split('_'), d = r.pfr_game_id, ms = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 18);
    const g = (key.get(t(hm) + '-' + t(aw)) || []).find((x) => Math.abs(x[1] * 60000 - ms) < 2 * 86400000); if (!g) continue;
    const id = espn.get(r.pfr_player_id) || r.pfr_player_id, pct = Math.round(100 * Math.max(+r.offense_pct || 0, +r.defense_pct || 0)), k = t(r.team) === g[2] ? 0 : 1;
    (raw[g[0]] ||= [[], []])[k].push(id, pct); names[id] = r.player; max[id] = Math.max(max[id] || 0, pct); team[id] = [r.pfr_player_id, t(r.team)];
  }
  const out = {}, nm = {}, off = {}, keep = (id) => max[id] >= 40;
  for (const [g, s] of Object.entries(raw)) out[g] = s.map((b) => { const o = []; for (let i = 0; i < b.length; i += 2) if (keep(b[i])) o.push(b[i], b[i + 1]); return o; });
  for (const id in names) if (keep(id)) { nm[id] = names[id]; if (latest.size && !latest.has(team[id][0] + team[id][1])) off[id] = 1; }
  return { season, week: wk, names: nm, off, games: out };
}

export async function fetchSnaps(season, games) {
  const txt = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('nflverse answered ' + r.status); return r.text(); };
  const [s, w] = await Promise.all(URLS(season).map(txt));
  const out = buildSnaps(parseCSV(s), parseCSV(w), games, season);
  if (!Object.keys(out.games).length) throw new Error('nflverse files had no usable games');
  return out;
}
