"""Sprawdzenie bilansu baku z aplikacji (lib/rules/fuel.ts, reguła R-01) względem programu liniowego.

Aplikacja liczy bilans zachłannie (bez solvera). Ten skrypt porównuje go na losowych danych z:
- LP z fuel_bounds.py (bez paliwa spoza kart): zachłanny nigdy nie daje WIĘCEJ litrów poza bakiem;
- LP z dopuszczonym paliwem spoza kart (gdy rejestr wymusza więcej km, niż starczy paliwa z kart): równe wyniki.
Uruchomienie: python3 scripts/analysis/check_tank_greedy.py (wymaga: pip install scipy)
"""
import random

from scipy.optimize import linprog


def lp(cap, c, fills, external):
    """fills: (litry, lo, hi). external=True: zmienne e_k >= 0, paliwo spoza kart przed tankowaniem k."""
    n = len(fills)
    xs = list(range(n))
    es = list(range(n, 2 * n)) if external else []
    os_ = list(range(n + len(es), 2 * n + len(es)))
    l0 = 2 * n + len(es)
    nv = l0 + 1
    cost = [-1.0] * n + [0.0] * (nv - n)
    A, b = [], []
    for k in range(n):
        low = [0.0] * nv  # poziom przed tankowaniem k >= 0
        high = [0.0] * nv  # poziom po tankowaniu k <= cap
        low[l0], high[l0] = -1, 1
        for j in range(k):
            low[xs[j]] = -1
        for j in range(k + 1):
            high[xs[j]] = 1
            if external:
                low[es[j]] = -1
                high[es[j]] = 1
        if k:
            low[os_[k]] += c
            low[os_[0]] -= c
            high[os_[k]] -= c
            high[os_[0]] += c
        A += [low, high]
        b += [0, cap]
    for k in range(1, n):
        row = [0.0] * nv
        row[os_[k - 1]], row[os_[k]] = 1, -1
        A.append(row)
        b.append(0)
    bounds = [(0, f) for f, _, _ in fills] + [(0, None)] * len(es) + [(lo, hi) for _, lo, hi in fills] + [(0, 0 if external else cap)]
    r = linprog(cost, A_ub=A, b_ub=b, bounds=bounds, method="highs")
    return sum(f for f, _, _ in fills) + r.fun if r.success else None


def greedy(cap, c, fills):
    """Ten sam algorytm co maxAbsorbedLiters/excessLiters w lib/rules/fuel.ts."""
    level, pos, absorbed = 0.0, fills[0][1], 0.0
    for k, (f, lo, hi) in enumerate(fills):
        if k:
            drive = min(c * (hi - pos), level)
            new = pos + drive / c
            if new < lo:
                drive, new = c * (lo - pos), lo
            level, pos = max(0.0, level - drive), new
        x = min(f, cap - level)
        level += x
        absorbed += x
    return max(0.0, sum(f for f, _, _ in fills) - absorbed)


TASK = [(38, 45170, 45170), (52, 45585, 45915), (35, 46085, 46085), (41, 46275, 46445), (48, 46465, 46465)]
print(f"Octavia, scenariusz A (55 l, 7,5 l/100): zachłanny {greedy(55, 0.075, TASK):.3f} l, LP {lp(55, 0.075, TASK, False):.3f} l")
print(f"Octavia, scenariusz B (50 l, 6,5 l/100): zachłanny {greedy(50, 0.065, TASK):.3f} l, LP {lp(50, 0.065, TASK, False):.3f} l")

random.seed(11)
equal_relaxed = harsher = 0
N = 5000
for _ in range(N):
    n = random.randint(1, 8)
    cap = random.choice([40, 50, 55, 60])
    c = random.choice([0.05, 0.065, 0.075, 0.09])
    pos, fills = random.randint(0, 1000), []
    for _ in range(n):
        lo = pos + random.choice([0, 0, random.randint(0, 600)])
        hi = lo + random.choice([0, 0, random.randint(0, 500)])
        fills.append((random.randint(5, 70), lo, hi))
        pos = hi
    g = greedy(cap, c, fills)
    equal_relaxed += abs(g - lp(cap, c, fills, True)) <= 1e-6
    strict = lp(cap, c, fills, False)
    harsher += strict is not None and g > strict + 1e-6
print(f"Losowe przypadki: {N}; zachłanny = LP z paliwem spoza kart: {equal_relaxed}; zachłanny surowszy niż LP: {harsher}")
