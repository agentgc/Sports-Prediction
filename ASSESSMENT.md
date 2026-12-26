# Honest assessment, v2.1

**It is a slightly better model. It is still not a proven money-maker.**

## What got better
- NFL totals improved the most: the typical miss fell from 10.65 to 10.41 points on newer seasons. Nearly all of that is weather.
- NFL and NBA margins improved by about 0.05 points. That is real but tiny.
- NFL injury odds were wrong and are now measured.
- NBA trades were a real gap. v2 never docked the old team and ignored the player for his first five games on the new one.

## What did not
- **No edge over the sportsbook.** Every league's overall record is below the 52.4% break-even. The sportsbook's numbers are still closer than ours for NFL, NBA and college.
- **NBA totals are the weakest part:** 648-717 (47.5%) against real lines. None of the new factors help them.
- Travel, altitude and coaching changes failed. So did NFL and college rest. They are left out.

## Problems found in v2 itself
- The commit messages say "market-anchored totals". The code does not anchor totals to the market. Lines are only used for comparison.
- v2's own NBA scorer adjustment helps margins but does nothing measurable for totals. The NFL quarterback adjustment for totals also faded in newer seasons. Both were left as they were, since you asked for additions. They are fair candidates for removal.

## Weakest points
1. **Forecast versus recorded weather.** Tested on one, runs on the other.
2. **NBA day-to-day is still a guess at 50%.** The job now logs every listing, so this can be fixed with real numbers in a few weeks.
3. **College quarterbacks depend on ESPN listing them.** That list has gaps, so many absences will be missed.
4. **The live feeds were not reachable while building this.** See the checklist.

## What would change my mind
100 or more graded games per adjustment on the Record page. The one lead worth watching is NFL Unders in bad weather.
