# Backtest

Every game is predicted using only earlier results. The replay runs the same `js/model.js` the site uses.

It has two advantages over real life: it knows which scorers and quarterbacks played, and it has actual weather instead of a forecast.

## v2 against v2.1, on seasons the new factors were not fitted on
Typical miss in points. Lower is better.

| | v2 margin | v2.1 margin | v2 total | v2.1 total | Sportsbook margin / total |
|---|---|---|---|---|---|
| NFL (1,047 games) | 9.82 | 9.78 | 10.65 | 10.41 | 9.41 / 10.14 |
| NBA (2,623) | 11.18 | 11.13 | 14.96 | 14.96 | 11.15 / 14.48 on the 1,365 with lines |

On those 1,365 NBA games, v2.1 misses by 11.29 and 15.14.

## Against closing lines, v2.1
| | Spreads | Totals | Winners: model / sportsbook |
|---|---|---|---|
| NFL 2015-2026 | 1,235-1,184 (51.1%) | 1,258-1,199 (51.2%) | 64.0% / 67.4% |
| NBA 2025-26 and 2026-27 | 704-661 (51.6%) | 648-717 (47.5%) | 67.0% / 67.0% |
| College 2022-2026 (2,303 with lines) | 1,161-1,134 (50.6%) | 1,134-1,169 (49.2%) | 70.0% / 71.3% |

Break-even at -110 is 52.4%. **Nothing here clears it.** The NBA rows are new: v2 had never been tested against NBA lines.

## Slices that look good, and why not to trust them yet
- NFL totals with a gap of 6 or more: 113-78 (59%). In the newer seasons alone, 46-32.
- Under in recorded rain or snow: 97-50. Under at 15+ mph wind: 126-90.

All of these use the weather that actually happened. A bettor only has a forecast, and these are a few slices picked out of many. The Record page will show whether it holds with real forecasts.

## Older v2 tests
The NBA totals fix and the points props checks are unchanged and still shown on the Record page.
