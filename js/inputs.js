// Turns the injury feed into the lookups the model asks for. Shared by the
// site and the daily job.
import { AVAILABILITY, normName } from './model.js';

// Returns avail(id, name) -> {p, status, since} or null if not on the report.
// NFL chances of playing differ by position, so pass the league.
export function availability(list, gameMs, league = 'nba') {
  const byId = new Map(), byName = new Map(), tab = (i) => AVAILABILITY[league === 'nfl' && i.pos === 'QB' ? 'nflQB' : league] || AVAILABILITY.nba;
  for (const i of list) {
    let p = tab(i)[String(i.status).toLowerCase()]; if (p == null) continue;
    // "Out" today does not mean out next week: past the listed return date, call it 50/50.
    if (p === 0 && i.back && Date.parse(i.back) <= gameMs - 43200000) p = 0.5;
    const v = { p, status: i.status, since: i.since };
    if (i.id) byId.set(i.id, v); byName.set(normName(i.name), v);
  }
  return (id, name) => (id && byId.get(id)) || byName.get(normName(name)) || null;
}

// Points missing around player s tonight, beyond what is normal for his team.
export function extraMissing(scorers, s, avail) {
  let x = 0;
  for (const o of scorers) if (o !== s && o.missed <= 30) { const a = avail(o.id, o.name); if (a || o.missed < 3) x += o.ppg * (o.share - (a ? a.p : 1)); }
  return Math.max(-30, Math.min(40, x));
}
