# Wolf Picks
A static site plus an hourly GitHub Actions job. No build step, no keys, no server.

Forecasts start from the sportsbook line. The model only gets a say in a league once finished games show it adds something. Spread and total leans are locked and graded as tests, not shown as picks.

| File | What it does |
|---|---|
| `js/model.js` | Ratings, adjustments, forecast, grading. Settings are at the top |
| `js/espn.js`, `js/inputs.js`, `js/weather.js` | ESPN feeds, injuries, NFL forecasts |
| `js/soccer.js` | Soccer: three-way chances from the sportsbook's prices, and grading |
| `js/app.js` | The pages |
| `scripts/update.mjs` | Hourly job: save results, relearn, lock picks, grade |
| `scripts/blend.mjs` | Learns how much to trust the model over the line |
| `scripts/backtest.mjs` | Replays the season with the same model |
| `scripts/soccer-backtest.py` | The test that kept our own soccer model out |
| `data/` | Owned by the job. `picks.json` and `soccer.json` are the public record: never overwrite them |

**Test:** `node --test tests/*.mjs`

**Data:** ESPN public feeds (undocumented, can change), Open-Meteo (free for non-commercial use, so check its terms before running ads or charging), nflverse snap counts.
