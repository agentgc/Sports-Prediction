# Backtest

Each game is predicted using only results from before that day. One advantage it has over real life: it knows who actually played, where the live site only has the injury report.

## NBA totals fix
Fitted on 2020-21 to 2024-25. Tested on 1,463 later games.

| Rule | Average error in total | Typical miss, total | Typical miss, margin |
|---|---|---|---|
| Old rule, rebuilt | 9.8 too low | 17.8 | 12.3 |
| Half dock on totals | 4.3 too low | 15.7 | 12.3 |
| No adjustment | 1.3 too high | 15.1 | 11.5 |
| **New rule** | 0.9 too high | 15.1 | 11.2 |

The new rule fixes the bias. For totals it is no better than ignoring injuries. It does help the margin a little.

**Unproven:** no NBA test against sportsbook totals yet. The daily job collects closing lines and adds that test once it has enough.

## Against closing lines
| | Spreads | Totals | Winners: model / sportsbook |
|---|---|---|---|
| NFL 2015-2026 | 1,219-1,200 (50.4%) | 1,197-1,260 (48.7%) | 64.1% / 67.4% |
| College 2022-2026 | 1,165-1,129 (50.8%) | 1,134-1,168 (49.3%) | 69.9% / 71.3% |

Break-even at -110 is 52.4%. NFL spreads with a gap of 6 or more went 81-58, but that is one of many slices, the likely range starts at 50%, and the same slice in college went 84-79. Don't bet on it.

## NBA points props
48,837 checks on the 1,463 later games. The spread of outcomes was adjusted once after looking at these games, so this is slightly flattering.

| Model said | Happened |
|---|---|
| 25% | 24% |
| 45% | 43% |
| 55% | 53% |
| 65% | 66% |
| 75% | 75% |
| 85% | 86% |

The percentages match real scoring at fixed marks of 9.5 to 29.5 points. They have **not** been tested against real prop lines.
