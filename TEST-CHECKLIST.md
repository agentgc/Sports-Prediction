# Test checklist, v2.1

## Already checked
- [x] v2's published NFL and NBA backtest numbers reproduced from its own code before anything changed
- [x] 25 automated tests: the 13 from v2, plus the new factors, forecast parsing and the ledger adding up
- [x] Daily job against a fake network: saves forecast and adjustments, freezes at kickoff, grades, survives an outage
- [x] Pages in Chrome at 360, 390 and 1200 pixels wide with sample feeds: no script errors, no sideways scroll
- [x] Open-Meteo down: games still load, with a note
- [x] nflverse 2026 files matched to all 228 NFL games

## Not verified: please check after uploading
ESPN and Open-Meteo could not be reached from where this was built.
- [ ] An outdoor NFL game shows Wind and Rain or snow lines that look right for that city
- [ ] A dome game says "Roof"
- [ ] Actions: "Update picks and grades" runs green, and its log says "snap counts" with a number over 200
- [ ] `data/picks.json` has picks with an `f` list (the adjustments)
- [ ] An NFL team with players out shows "Other regulars out or back", with names you recognize
- [ ] The NBA page marks a team that played last night as Back-to-back
- [ ] The College page loads without an injury note. If the note shows, ESPN is blocking or has moved that list
- [ ] A college quarterback you know is out actually moves the number
- [ ] The next day, Record shows counts under "Is each adjustment helping?"
- [ ] The site on a real iPhone and a real Android phone

## Run it yourself
Needs Node 22 or newer.

    npm test
    npm run backtest
