# What was tested

## The rule, set before looking at results
Each factor was measured against what v2 got wrong. It had to pass all three:
1. Clear in the older seasons (t of 2 or more).
2. Same direction in newer seasons it was not fitted on (t of 1.645 or more).
3. Smaller squared error in those newer seasons.

The shipped sizes are the older-season fits. They were not re-tuned on the newer ones.

| League | Fitted on | Checked on |
|---|---|---|
| NFL | 2015-2021 (1,435 games) | 2022-2026 (1,047) |
| NBA | 2020-21 to 2023-24 (4,483) | 2024-25 to 2026-27 (2,623) |
| College, schedule factors | 2015-2021 (3,218) | 2022-2026 (2,743) |
| College, injuries | 2021-2023 (1,549) | 2024-2026 (1,712) |

About 120 checks were run, many overlapping. With a two-part rule this strict, fewer than one should pass by pure luck.

**Two changes were made after the first look:**
- Factors are now compared with an average game instead of with zero, because ratings already contain average weather. This applies to every factor.
- The pre-game NFL injury test first missed (t 1.5). It treated players on injured reserve as healthy. With reserve lists added it passed (t 2.7). It had one retry.

## Passed
t = strength of evidence. Bigger is stronger.

| Factor | Size | Older t | Newer t | Beyond the closing line? |
|---|---|---|---|---|
| NFL wind, total | -0.28 per mph over 6.3 | 4.4 | 3.5 | Yes, but see below |
| NFL rain or snow, total | -5.2 | 3.7 | 3.0 | Yes, but see below |
| NFL regulars out, margin | 0.54 per full-time player, limit 3 | 2.9 | 2.7 | No |
| NBA back-to-back, margin | 1.7 | 4.1 | 3.6 | No |
| NBA traded scorer, margin | 8% of average, limit 3 | 2.4 | 2.4 | No |
| College main quarterback out, margin | 4.8 | 4.4 | 3.7 | No |

**NFL chance of playing**, players with regular roles:

| Status | v2 assumed | 2015-2021 | 2022-2026 |
|---|---|---|---|
| Questionable | 50% | 71.5% | 70.7% |
| Doubtful | 25% | 1.1% | 1.0% |

Quarterbacks listed questionable played 52% of the time (282 cases).

## Failed, left out
| Factor | Older t | Newer t |
|---|---|---|
| NFL rest difference | 1.0 | 2.7 |
| NFL bye | 0.7 | 2.0 |
| NFL travel miles / time zones | 0.3 / -0.9 | -0.4 / -0.4 |
| NFL second straight road game | 1.6 | 0.2 |
| NFL cold below 40 | -0.9 | -3.9 |
| NFL coaching change (23) | -0.7 | -0.7 |
| NFL trades | 0.0 | -0.1 |
| NBA miles / time zones | -0.3 / -0.1 | 0.9 / 1.8 |
| NBA altitude | 2.6 | -0.4 |
| NBA long road trip | 1.5 | -0.1 |
| NBA coaching change (13) | -0.8 | -0.2 |
| NBA back-to-back, total | 2.4 | 1.1 |
| College rest difference / bye | 1.0 / 1.0 | 1.3 / 1.5 |
| College travel / time zones | 0.9 / 0.7 | 2.6 / 1.6 |
| College lead rushers / receivers out | 2.4 / 2.8 | 1.6 / 1.6 |

NBA "3 games in 4 nights" also passed alone, but added nothing clear once back-to-backs were counted. NFL positions tested one at a time mostly failed, so only the team-wide number is used.

NFL body part did not predict who plays (t 0.6). Practice participation did (t 2.5), but ESPN's feed doesn't carry it, so it is not used.

The NBA coaching list, and five NFL changes in 2024 and 2025, were entered by hand and not checked against a source.

## Could not be tested
- **College weather:** no past weather, and Open-Meteo was blocked where this was built.
- **NBA day-to-day:** no past injury reports. Still 50%, still a guess.
- **College coaching changes, transfers and other injuries:** no usable history.

## The weather caveat
The tests used weather **recorded at the game**. The site uses a **forecast** from a different source. Expect the live effect to be weaker. Counting 1 mm over three hours as "wet" is a judgment call that was not tested.

Data: nflverse and sportsdataverse public files. Scripts are in `research/`.
