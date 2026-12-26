# Wolf Picks

A static site. No build step, no keys, no server.

## Put it online
Keep your old site until this one checks out.

1. Unzip, then upload everything inside the `wolf-picks` folder to a **new** GitHub repository.
2. `.github` is a hidden folder and may be skipped. If so: **Add file > Create new file**, name it `.github/workflows/update.yml`, and paste in the text of `setup-update.yml`.
3. **Settings > Pages**: deploy from your main branch, root folder.
4. **Settings > Actions > General > Workflow permissions**: Read and write.
5. **Actions > Update picks and grades > Run workflow**. This starts the public record.
6. Go through `TEST-CHECKLIST.md`.

Without steps 4 and 5 the picks still work, but the Record page stays empty.

To use your own wolf, replace `img/wolf.svg`.

## Files
| File | What it does |
|---|---|
| `js/model.js` | The model, limits, grading. Settings are at the top |
| `js/espn.js` | Reads ESPN's feeds |
| `js/inputs.js` | Injury list lookups |
| `js/app.js` | The pages |
| `scripts/update.mjs` | Daily job: lock picks, grade results |
| `scripts/backtest.mjs` | Replays the season with the same model |
| `data/` | Results, picks, backtest numbers |

## Data
The site and the daily job read only ESPN's public feeds. They are undocumented and can change without notice.

One exception, used once: this season's starting results came from public copies (sportsdataverse for NBA and college, nflverse for the NFL), so the site works on day one. Past seasons from the same places were used for testing and are not included.
