// Game-time forecast from Open-Meteo (free, no key, browser friendly).
// NFL only: past college weather was not available to test, so college has none.
// Roofs that open are treated as closed, because nobody publishes the plan early.
import { getJSON } from './espn.js';
const API = 'https://api.open-meteo.com/v1/forecast', HOUR = 3600000;
// ESPN team id -> [lat, lon] of the home stadium, or 0 for a roof.
export const STADIUM = { 22: 0, 1: 0, 33: [39.28, -76.62], 2: [42.77, -78.79], 29: [35.23, -80.85], 3: [41.86, -87.62], 4: [39.1, -84.52], 5: [41.51, -81.7], 6: 0, 7: [39.74, -105.02], 8: 0, 9: [44.5, -88.06], 34: 0, 11: 0, 30: [30.32, -81.64], 12: [39.05, -94.48], 14: 0, 24: 0, 13: 0, 15: [25.96, -80.24], 16: 0, 17: [42.09, -71.26], 18: 0, 19: [40.81, -74.07], 20: [40.81, -74.07], 21: [39.9, -75.17], 23: [40.45, -80.02], 26: [47.6, -122.33], 25: [37.4, -121.97], 27: [27.98, -82.5], 10: [36.17, -86.77], 28: [38.91, -76.86] };
export const WET_MM = 1;                               // this much over three hours counts as rain or snow

export function forecastURL(spots) {
  const q = new URLSearchParams({ latitude: spots.map((s) => s[0]).join(','), longitude: spots.map((s) => s[1]).join(','), hourly: 'temperature_2m,precipitation,wind_speed_10m', wind_speed_unit: 'mph', temperature_unit: 'fahrenheit', precipitation_unit: 'mm', timeformat: 'unixtime', timezone: 'GMT', forecast_days: '10' });
  return API + '?' + q;
}
// One location's reply -> {wind, wet, mm, temp} for the three hours after kickoff, or null.
export function atKickoff(j, ms) {
  const h = j?.hourly; if (!h?.time?.length || !h.wind_speed_10m || !h.precipitation) return null;
  const i = h.time.findIndex((t) => t * 1000 > ms - HOUR / 2); if (i < 0 || h.time[i] * 1000 > ms + HOUR || i + 3 >= h.time.length) return null;
  const w = h.wind_speed_10m.slice(i, i + 4), p = h.precipitation.slice(i + 1, i + 4);   // precipitation covers the hour before its stamp
  if ([...w, ...p].some((x) => x == null || !Number.isFinite(x))) return null;
  const mm = p.reduce((x, y) => x + y, 0);
  return { wind: w.reduce((x, y) => x + y, 0) / w.length, wet: mm >= WET_MM ? 1 : 0, mm, temp: h.temperature_2m?.[i] ?? null };
}
// events -> {eventId: wx}. Missing id = unknown, so no adjustment is made.
export async function forecasts(l, events, opt) {
  const out = {}, need = [];
  if (l !== 'nfl') return out;
  for (const e of events) {
    if (e.state !== 'pre') continue;
    if (e.indoor) { out[e.id] = { indoor: true }; continue; }
    if (e.n) continue;                                  // neutral site: not the home team's stadium
    const s = STADIUM[e.home.id]; if (s === 0) out[e.id] = { indoor: true }; else if (s) need.push([e, s]);
  }
  if (!need.length) return out;
  const j = await getJSON(forecastURL(need.map((x) => x[1])), { tries: 2, timeout: 8000, who: 'Open-Meteo', ...opt }), list = Array.isArray(j) ? j : [j];
  need.forEach(([e], i) => { const w = atKickoff(list[i], e.ms); if (w) out[e.id] = w; });
  return out;
}
