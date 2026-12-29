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

## Soccer: our own model was tested and left out
Team goal ratings and a Dixon-Coles score grid, settings chosen on 2013 to 2019 and checked on July 2019 to September 2026 (MLS to December 2024). Rerun it with `scripts/soccer-backtest.py`.

| | Games | Right: model / sportsbook | Brier: model / sportsbook |
|---|---|---|---|
| Premier League | 2,617 | 52.9% / 54.6% | 0.589 / 0.573 |
| La Liga | 2,628 | 52.5% / 53.8% | 0.588 / 0.578 |
| Bundesliga | 2,082 | 51.2% / 52.5% | 0.597 / 0.582 |
| Serie A | 2,613 | 52.9% / 54.4% | 0.591 / 0.573 |
| Ligue 1 | 2,297 | 50.5% / 52.5% | 0.605 / 0.588 |
| MLS | 2,459 | 47.7% / 48.7% | 0.631 / 0.615 |

- Giving the model even 2% of the say made the forecast worse, in both the older and the newer seasons.
- Over/under 2.5 leans went 5,981-6,255, about 5.5% lost per unit at the listed prices.
- The sportsbook's favorites, once its cut is removed, won about as often as the price said: 40% said, 41% happened; 60% and 61%; 80% and 80%.

The three-outcome Brier score here runs from 0 to 2, so it cannot be compared with the two-way scores above.
Data: football-data.co.uk, through the Club-Football-Match-Data repository on GitHub.
