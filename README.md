# Wolf Picks

A static site. No build step, no keys, no server.

## Update from v2 to v2.1
1. Unzip. Upload everything inside the `wolf-picks` folder to your existing repository, replacing the old files.
2. **Don't overwrite `data/picks.json` if the daily job has already saved picks.** That file is your public record. The one in this zip is empty.
3. **`.github/workflows/update.yml` MUST be uploaded, at exactly that path.** It is hidden, so drag-and-drop uploads often skip it — and without it the hourly job never runs and `data/picks.json` stays empty. A workflow file at the repo root (e.g. `setup-update.yml`) does nothing; GitHub only runs `.github/workflows/*.yml` on the default branch. Also upload `.nojekyll`.
4. **Settings > Actions > General > Workflow permissions** must be **Read and write** (the workflow also declares `permissions: contents: write`, but the repo setting can cap it).
5. **Actions > Update picks and grades > Run workflow**, then confirm a `wolf-picks-bot` commit lands and `data/picks.json` is no longer `{"picks":[]}`.
6. Go through `TEST-CHECKLIST.md`.

New to the site? Also set **Settings > Pages** to your main branch, and **Settings > Actions > General > Workflow permissions** to Read and write.

## Files
| File | What it does |
|---|---|
| `js/model.js` | The model, limits, grading. Settings are at the top |
| `js/espn.js` | Reads ESPN's feeds |
| `js/inputs.js` | Injury list lookups |
| `js/weather.js` | Stadium locations and Open-Meteo forecasts |
| `js/app.js` | The pages |
| `scripts/update.mjs` | Daily job: lock picks, grade results |
| `scripts/nflverse.mjs` | NFL snap counts for the daily job |
| `scripts/backtest.mjs` | Replays the season with the same model |
| `data/` | Results, picks, backtest numbers |
| `research/` | The scripts behind `docs/FACTORS.md`. The site doesn't use them |

## Data
No keys anywhere.
- **ESPN public feeds:** games, scores, injuries, lines. Undocumented, and can change without notice.
- **Open-Meteo:** NFL forecasts. Its free service is for non-commercial use, so check its terms before you run ads or charge.
- **nflverse:** NFL snap counts and rosters, downloaded by the daily job.

This season's starting results came from public copies (sportsdataverse and nflverse). Past seasons were used for testing and are not included.
