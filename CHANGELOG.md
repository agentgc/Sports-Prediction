# Changelog

## 3.2.0 (December 29, 2026): soccer
- New Soccer tab: Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and MLS. Home, draw and away chances plus over/under goals.
- The chances are the sportsbook's prices with its cut removed. Our own goals model was tested on 14,696 games, lost in all six leagues and is left out (`docs/BACKTEST.md`).
- The hourly job locks and grades soccer in its own file, `data/soccer.json`. It has its own Record tab and is not mixed into "All".

## 3.1.0 (December 28, 2026): player props record
- New "Is it right on player props?" section on the Record page: calls right, overs and unders, average miss against the line, every recent result and the calls still waiting. It shows even before anything is graded.
- Players who sat out are marked and not counted. A box score that fails to load is retried for three days, so its props still get graded.
- The model is unchanged.

## 3.0.0 (December 28, 2026): line first, always reporting
- Forecasts start from the sportsbook line. An hourly learner decides how much the model may move it (`data/blend.json`).
- Spreads and totals say "No pick". Leans are still locked and graded. NBA totals are no longer tracked. NFL bad-weather Unders are on trial.
- The job runs every hour, day and night, and saves its work even when a feed fails. The Record page shows how many of the last 24 reports arrived.
- Cleaner pages, with details folded away. Old-version sections removed.

## 2.1.1 (December 28, 2026) — honesty/calibration, no new edge claimed

- Spread/total picks now show a cover chance after shrinking the model-vs-line gap toward the market (×0.4, a conservative prior anchor, not fitted), against the 52.4% break-even at assumed −110 prices, with a No bet / Paper only verdict. Backtest hit rates (spreads ~51%, totals ~48–51%) are below break-even, so nothing is presented as a proven bet.
- Record page adds log loss (model vs sportsbook) and closing-line value for spreads/totals from the closing lines already stored with each pick. Sustained positive CLV over 250+ graded picks is the gate for reconsidering any bet verdict; the shrink factor should then be refit walk-forward.
- Stale ESPN/season data now freezes verdicts to "Stale data — no bet" instead of only warning.
- Tests: 27 passing, including cover-probability shrink, paper-only verdicts, log loss and CLV signs. (Local v2.1 tests that had never been pushed are included; remote test file was a strict subset.)

## 2.1.0 (December 26, 2026)

**Added to the model** (each passed on seasons it was not fitted on, see `docs/FACTORS.md`)
- NFL totals: wind, and rain or snow, from an Open-Meteo forecast at the stadium. Roofs count as calm and dry.
- NFL margin: every regular who is out, not just the quarterback. Limit 3 points a team.
- NFL injury odds, now measured: questionable 71% (quarterbacks 52%), doubtful 1%. Was 50% and 25%.
- NBA margin: 1.7 points for the second night of a back-to-back.
- NBA margin: traded scorers move from the old team to the new one. Limit 3 points.
- College margin: 4.8 points when the main quarterback is listed out.

**Tested and left out:** NFL and college rest, travel and altitude, coaching changes, NFL trades, cold, injured body part, college rushers and receivers.

**Site**
- "Why these numbers" is now a line-by-line ledger that adds up to the projection.
- Every adjustment says Unproven until 100 live games are graded and the result is clear. It can also turn to Hurting.
- Record page: whether each adjustment helps, and how often listed players really play.
- "How it works" lists everything tested, including what failed.
- Backtest table now includes NBA closing lines.

**Data**
- Two new sources: Open-Meteo (read by the browser and the daily job) and nflverse (daily job only). No keys.
- New files: `data/nfl-snaps.json`, `data/factors.json`. `data/cfb.json` now stores quarterbacks.
- If either source fails, that adjustment is skipped and the page says so.

## 2.0.0 (December 26, 2026)

**Model**
- Missing NBA scorers now take 12% of their average off the margin and 6% off the total. Limits per team: 6 and 3 points. Was 100% of both, limit 10.
- Games a player already missed count less, and returning players add points.
- Day-to-day counts as a 50% chance to play instead of a full absence. **Unverified guess:** ESPN does not publish old injury reports.
- NFL: only the starting quarterback counts, up to 5 points of margin and 2 of total. Fitted on the same seasons it was tested on, so treat it as provisional.
- College: no injury adjustment.
- Team ratings adjust for opponent and favor recent games.

**Record**
- New public Record page: wins and losses, sample size, likely range, Brier score against the sportsbook, calibration, and an alarm if totals lean one way.
- A daily GitHub job saves picks before games start, then grades them. Started games are never edited.
- Christmas results are shown as unverified and are not counted.

**Props**
- NBA points: real DraftKings line when ESPN has it, projection, range, every input and every limit. Labels stop at Medium.
- Football props no longer say Yes or No. They were never tested, so they show season averages only.

**Site**
- Loading, empty, offline, partial-failure and retry states. Falls back to the last saved games if ESPN stops answering.
- No outside libraries or fonts. Prop lines load only when opened.
- Wolf badge in the upper right only. No insurance branding.
