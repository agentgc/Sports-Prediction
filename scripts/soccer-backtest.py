"""Did our own soccer model add anything to the sportsbook? (No. See docs/BACKTEST.md.)
Walk-forward: each four-day block is predicted from earlier results only. Team
goal ratings (same ridge method as js/model.js) feed a Dixon-Coles score grid.
Settings were chosen on July 2013 to June 2019 and checked on July 2019 onward.
Data (45 MB, not in this repo), originally from football-data.co.uk:
  https://raw.githubusercontent.com/xgabora/Club-Football-Match-Data-2000-2025/main/data/Matches.csv
Run: python3 scripts/soccer-backtest.py Matches.csv      (needs numpy)"""
import csv, datetime as dt, math, sys
import numpy as np
NAMES = {'E0': 'Premier League', 'SP1': 'La Liga', 'D1': 'Bundesliga', 'I1': 'Serie A', 'F1': 'Ligue 1', 'USA': 'MLS'}
HALF, RIDGE, HFA, RHO, LOOK = 400, 4, 0.45, -0.05, 1100
num = lambda x: float(x) if x else None
G = {k: [] for k in NAMES}
for r in csv.DictReader(open(sys.argv[1])):
    if r['Division'] in G and r['FTHome'] and r['MatchDate'] >= '2010':
        G[r['Division']].append((dt.date.fromisoformat(r['MatchDate'][:10]).toordinal(), r['HomeTeam'], r['AwayTeam'], int(num(r['FTHome'])), int(num(r['FTAway'])), *[num(r[k]) for k in ('OddHome', 'OddDraw', 'OddAway', 'Over25', 'Under25')]))
I = np.arange(11); FACT = np.array([1 / math.factorial(i) for i in I]); SUM = np.add.outer(I, I)
def grid(h, a):
    M = np.outer(np.exp(-h) * h ** I * FACT, np.exp(-a) * a ** I * FACT)
    M[0, 0] *= 1 - h * a * RHO; M[0, 1] *= 1 + h * RHO; M[1, 0] *= 1 + a * RHO; M[1, 1] *= 1 - RHO; M /= M.sum()
    return np.tril(M, -1).sum(), np.trace(M), np.triu(M, 1).sum(), M[SUM > 2.5].sum()
def rate(games, asof):
    ids = {}; rows = []
    for g in games:
        for t in g[1:3]: ids.setdefault(t, len(ids))
        rows.append((ids[g[1]], ids[g[2]], g[3], g[4], .5 ** ((asof - g[0]) / HALF)))
    n = len(ids); h, a, hs, as_, w = map(np.array, zip(*rows)); mu = (w * (hs + as_)).sum() / (2 * w.sum()); o = np.zeros(n); d = np.zeros(n); c = HFA / 2
    den = RIDGE + np.bincount(h, w, n) + np.bincount(a, w, n)
    for _ in range(25):
        o = (np.bincount(h, w * (hs - mu - c - d[a]), n) + np.bincount(a, w * (as_ - mu + c - d[h]), n)) / den
        d = (np.bincount(a, w * (hs - mu - c - o[h]), n) + np.bincount(h, w * (as_ - mu + c - o[a]), n)) / den
    return ids, mu, o, d, np.bincount(h, minlength=n) + np.bincount(a, minlength=n)
def run(k, y0, y1):
    out = []; cur = None; lo, hi = dt.date(y0, 7, 1).toordinal(), dt.date(y1, 7, 1).toordinal()
    for g in G[k]:
        if not lo <= g[0] < hi: continue
        if g[0] // 4 != cur:
            cur = g[0] // 4; s = cur * 4; ids, mu, o, d, cnt = rate([x for x in G[k] if s - LOOK <= x[0] < s], s)
        i, j = ids.get(g[1]), ids.get(g[2])
        if i is None or j is None or min(cnt[i], cnt[j]) < 6 or not all(g[5:8]): continue
        p = grid(max(.2, mu + o[i] + d[j] + HFA / 2), max(.2, mu + o[j] + d[i] - HFA / 2)); q = np.array([1 / x for x in g[5:8]]); q /= q.sum()
        out.append((*p, *q, 0 if g[3] > g[4] else 1 if g[3] == g[4] else 2, g[3] + g[4], g[8] or 0, g[9] or 0))
    return np.array(out)
def show(name, x):
    y = x[:, 7].astype(int); Y = np.eye(3)[y]; P, Q = x[:, :3], x[:, 4:7]
    ll = lambda p: -np.log(p[range(len(x)), y]).mean()
    print(f'{name:15}{len(x):6} games | right: model {(P.argmax(1) == y).mean():.3f} book {(Q.argmax(1) == y).mean():.3f} | Brier: model {((P - Y) ** 2).sum(1).mean():.4f} book {((Q - Y) ** 2).sum(1).mean():.4f} | log loss: model {ll(P):.4f} book {ll(Q):.4f}')
for title, y0, y1 in (('CHOSEN ON 2013-2019', 2013, 2019), ('CHECKED ON 2019-2026', 2019, 2027)):
    R = {k: run(k, y0, y1) for k in NAMES}; Z = np.vstack(list(R.values())); y = Z[:, 7].astype(int); print(title)
    for k, x in R.items(): show(NAMES[k], x)
    show('All', Z)
    print('log loss by weight on the model:', {w: round(float(-np.log(((1 - w) * Z[:, 4:7] + w * Z[:, :3])[range(len(Z)), y]).mean()), 5) for w in (0, .02, .05, .1, .2)})
    T = Z[(Z[:, 9] > 1) & (Z[:, 10] > 1)]; q = (1 / T[:, 9]) / (1 / T[:, 9] + 1 / T[:, 10]); ov = T[:, 3] > q; win = np.where(ov, T[:, 8] > 2.5, T[:, 8] < 2.5)
    print(f'over/under 2.5 leans: {int(win.sum())}-{int((~win).sum())} ({win.mean():.3f}), return {(win * np.where(ov, T[:, 9], T[:, 10]) - 1).mean():+.3f} per unit; likelier side by the odds right {((q > .5) == (T[:, 8] > 2.5)).mean():.3f}')
    top = Z[:, 4:7].max(1); hit = Z[:, 4:7].argmax(1) == y
    print('book favorite, said / happened:', [(f'{a:.0%}+', int(m.sum()), round(float(top[m].mean()), 3), round(float(hit[m].mean()), 3)) for a, b in ((.33, .45), (.45, .55), (.55, .65), (.65, .75), (.75, 1)) for m in [(top >= a) & (top < b)]], 'draws', round(float((y == 1).mean()), 3), '\n')
