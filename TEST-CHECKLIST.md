# Test checklist

## Already checked
- [x] 13 automated tests: grading, spread direction, limits, feed parsing
- [x] Daily job against a fake ESPN: saves a pick, freezes it at game time, grades it, survives an outage
- [x] Pages at 360, 390 and 1200 pixels wide in Chrome with sample ESPN data: no errors, no sideways scroll
- [x] ESPN down, then "Try again" works
- [x] ESPN field names compared with live responses for the NFL and NBA scoreboards, NBA injuries, NBA box score, closing odds and NBA props

## Not verified: please check after uploading
- [ ] The real site loads games in your browser (all three leagues)
- [ ] On a real iPhone and a real Android phone
- [ ] Opening Player props on an NBA game shows lines. If ESPN blocks that feed in browsers, you will see projections without lines
- [ ] Actions tab: "Update picks and grades" runs green the first time
- [ ] After that run, `data/picks.json` has picks in it and the site updates
- [ ] The next day, the Record page shows graded games that match the real scores
- [ ] An NFL game's starting quarterbacks save correctly (that box score format was not checked live)
- [ ] College scoreboard and NFL injury feeds (not checked live)

## Run it yourself
Needs Node 22 or newer.

    npm test
    npm run backtest
