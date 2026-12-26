# Honest assessment

**I did not have your site's code.** Nothing was attached, no GitHub account was linked, and a search did not find the public site. This is a full replacement built from your description. Notes about the old version are tests of the rule you described, not a review of its code.

## Actually broken

1. **The star-out dock cuts totals far too hard.** I rebuilt your rule (full scoring average, 10 point cap per team, applied to margin and total) and ran it on 1,463 NBA games. It put totals 9.8 points too low. You saw 8 to 13. Two causes:
   - *Teammates replace the points.* Over five seasons, a missing scorer cost his team's margin about 12% of his average, and the total about 6%.
   - *Double counting.* A star out for three weeks is already missing from his team's recent scores. Docking him again counts the absence twice.
   On the margin, two injured teams cancel out. On the total they add up, so totals show it most. Half a dock is still too much: 4.3 points too low.

2. **The Christmas totals grade looks wrong.** Of the eight NFL and NBA games on December 25, seven finished **under** ESPN's closing total. A model leaning Under on 9 of 10 should have gone at least 5-3 on totals, not 3-5, whichever eight of the ten December 24-25 games were graded. Possible causes: over and under swapped, a different line used, or a different set of games. I can't tell which without the picks.
   | Game | Closing total | Final |
   |---|---|---|
   | SA at NY | 211.5 | 184, under |
   | MIA at BOS | 226.5 | 216, under |
   | PHI at LAL | 218.5 | 230, **over** |
   | OKC at MIN | 223.5 | 221, under |
   | DEN at GS | 236.5 | 224, under |
   | GB at CHI | 47.5 | 40, under |
   | BUF at DEN | 53.5 | 44, under |
   | LAR at SEA | 38.5 | 33, under |

3. **Lines vanish after the game.** The finished Christmas game I checked had no line in ESPN's scoreboard feed. Anything graded afterwards needs the line saved beforehand. The new version saves it.

4. **No proven edge, before or after this fix.** Against closing lines the new model is a coin flip: NFL totals 1,197-1,260 and spreads 1,219-1,200 since 2015. College is the same. The sportsbook also picks winners better (67.4% to 64.1% in the NFL). Scores and injuries alone do not beat a closing line.

## Not evidence of anything

5-3, 2-6 and 3-5 are eight games. A coin goes 2-6 or worse about one time in seven. The 9-of-10 Under lean and the size of the gap were the real warning, not the record.

## Cosmetic

Loading and error screens, phone layout, badge position and branding. Worth doing, but none of it changes a pick.
