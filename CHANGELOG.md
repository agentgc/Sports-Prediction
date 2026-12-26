# Changelog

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
