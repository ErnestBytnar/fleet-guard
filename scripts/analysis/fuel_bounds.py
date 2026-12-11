"""Bilans baku Octavii: ile litrów z kart NIE mogło fizycznie trafić do auta.

Model: poziom paliwa L w baku, 0 <= L <= pojemność. Między tankowaniami auto zużywa
km * spalanie. Szukamy maksymalnej ilości paliwa, które MOGŁO trafić do baku
(najkorzystniejszy wariant dla użytkowników) -> reszta to dolna granica "nadwyżki".

Licznik w chwili tankowania:
- wariant główny: ZAKRES z rejestru (w trakcie rezerwacji [start, koniec], poza rezerwacją
  [ostatni zwrot, następny start]); LP wybiera stan najkorzystniejszy dla kierowców. Tyle samo wie
  aplikacja (reguła R-01), więc analiza i alert podają te same liczby;
- wariant "przy ZAŁ-5": punkt (Kraków w połowie luki 330 km, Tarnów w połowie trasy 170 km).

Uwagi do interpretacji:
- Wynik łączny jest jednoznaczny, ale rozkład "per tankowanie" to tylko JEDNO z wielu optymalnych
  rozwiązań LP. Nie wolno na jego podstawie przypisywać nadwyżki do paragonu ani osoby.
- Scenariusze C/D (do pełna) liczą km przy ZAŁ-5; lista ma 4 pozycje: tankowania 2-5.
- Uruchomienie: python3 scripts/analysis/fuel_bounds.py (wymaga: pip install scipy)
"""
from scipy.optimize import linprog

PRICE = 6.10
# tankowania: (opis, litry, licznik min, licznik max) - zakres licznika z rejestru rezerwacji
FILLS = [("03.11 08:10 Orlen Rzeszów", 38, 45170, 45360),   # w trakcie rez. 45 170-45 360
         ("07.11 10:15 Shell Kraków", 52, 45585, 45915),    # luka między zwrotem 06.11 a startem 09.11
         ("10.11 07:50 Orlen Rzeszów", 35, 46085, 46085),   # między zwrotem 09.11 a startem 10.11
         ("12.11 15:30 Orlen Tarnów", 41, 46275, 46445),    # w trakcie rez. 46 275-46 445
         ("13.11 21:10 Orlen Rzeszów", 48, 46465, 46465)]   # po zwrocie 13.11; brak późniejszego odczytu
RANGES = [(lo, hi) for _, _, lo, hi in FILLS]
# ZAŁ-5: Kraków w połowie luki (45 585 + 165), Tarnów w połowie trasy (46 275 + 85).
# Wariant "całe 330 km przed Krakowem" jest fizycznie niespójny: 745 km na jednym baku 55 l przy 7,5 l/100.
POINTS = [45170, 45585 + 165, 46085, 46275 + 85, 46465]
ZAL5 = [(p, p) for p in POINTS]
KM_ZAL5 = [b - a for a, b in zip(POINTS, POINTS[1:])]   # [580, 335, 275, 105]


def min_diverted(cap, c, odo, sub=None):
    """LP: zmienne x_k (litry do baku), o_k (licznik przy tankowaniu k), L0 (poziom przed 1. tankowaniem)."""
    idx = list(sub) if sub is not None else list(range(len(FILLS)))
    f = [FILLS[i][1] for i in idx]
    rng = [odo[i] for i in idx]
    n = len(idx)
    nv = 2 * n + 1
    xs, os_, l0 = range(n), range(n, 2 * n), 2 * n
    cost = [-1.0] * n + [0.0] * (n + 1)          # max sum x
    A, b = [], []
    for k in range(n):
        # przed tankowaniem k: L0 + sum_{j<k} x_j - c*(o_k - o_0) >= 0
        row = [0.0] * nv
        row[l0] = -1.0
        for j in range(k):
            row[xs[j]] = -1.0
        if k:
            row[os_[k]] += c
            row[os_[0]] -= c
        A.append(row); b.append(0.0)
        # po tankowaniu k: L0 + sum_{j<=k} x_j - c*(o_k - o_0) <= cap
        row = [0.0] * nv
        row[l0] = 1.0
        for j in range(k + 1):
            row[xs[j]] = 1.0
        if k:
            row[os_[k]] -= c
            row[os_[0]] += c
        A.append(row); b.append(cap)
    for k in range(1, n):                       # licznik nie maleje
        row = [0.0] * nv
        row[os_[k - 1]] = 1.0
        row[os_[k]] = -1.0
        A.append(row); b.append(0.0)
    bounds = [(0, fl) for fl in f] + list(rng) + [(0, cap)]
    res = linprog(cost, A_ub=A, b_ub=b, bounds=bounds, method="highs")
    assert res.success, res.message
    x = res.x[:n]
    return sum(f) - sum(x), [fl - xi for fl, xi in zip(f, x)]


def to_full(cap, c, km):
    """Każde tankowanie do pełna (pierwsze napełnia bak); nadwyżka = litry ponad wolne miejsce."""
    out = []
    for i in range(1, len(FILLS)):
        room = km[i - 1] * c
        out.append(max(0.0, FILLS[i][1] - room))
    return sum(out), out


print("Łącznie zatankowano:", sum(f[1] for f in FILLS), "l =", round(sum(f[1] for f in FILLS) * PRICE, 2), "zł")
print("Km między 1. a ostatnim tankowaniem (najwięcej):", RANGES[-1][1] - RANGES[0][0])
print()
print(f"{'scenariusz':56} {'nadwyżka l':>10} {'zł':>6}")
rows = [
    ("A najkorzystniejszy: bak 55 l, 7,5 l/100", *min_diverted(55, 0.075, RANGES)),
    ("B bazowy: bak 50 l, 6,5 l/100", *min_diverted(50, 0.065, RANGES)),
    ("C 'do pełna': bak 50 l, 6,5 l/100 (km przy ZAŁ-5)", *to_full(50, 0.065, KM_ZAL5)),
    ("D pesymistyczny: do pełna, 50 l, 6,0 l/100 (km przy ZAŁ-5)", *to_full(50, 0.060, KM_ZAL5)),
    ("wariant A przy ZAŁ-5", *min_diverted(55, 0.075, ZAL5)),
    ("wariant B przy ZAŁ-5", *min_diverted(50, 0.065, ZAL5)),
]
for name, tot, per in rows:
    print(f"{name:56} {tot:10.1f} {tot * PRICE:6.0f}   per tankowanie: {[round(float(p), 1) for p in per]}")

print()
for cap in (50, 55):
    print(f"Spalanie, przy którym nadwyżka znika (bak {cap} l): "
          f"{(214 - cap) / 1295 * 100:.1f} l/100 km (norma 6,5)")
print()
print("Okno 12.11 15:30 - 13.11 21:10 (41 + 48 l):")
for cap, c in ((55, 0.075), (50, 0.065)):
    main = min_diverted(cap, c, RANGES, sub=(3, 4))[0]
    zal5 = min_diverted(cap, c, ZAL5, sub=(3, 4))[0]
    print(f"  bak {cap} l, {c * 100:.1f} l/100: {main:.1f} l (licznik z rejestru, do 190 km); "
          f"{zal5:.1f} l przy ZAŁ-5 (105 km)")
print()
print("Nieautoryzowany przejazd 330 km: paliwo", [round(330 * c, 1) for c in (0.06, 0.065, 0.075)],
      "l ->", [round(330 * c * PRICE) for c in (0.06, 0.065, 0.075)], "zł; kilometrówka 1,15 zł/km:", round(330 * 1.15, 2))
# Tesla
kwh_per_100 = 36 / 190 * 100
print(f"Tesla: kalibracja zużycia z 16.11: 36 kWh / 190 km = {kwh_per_100:.1f} kWh/100 km")
for k in (15, kwh_per_100):
    e = 327 * k / 100
    cost = 95 + max(0, e - 38) * 0.80
    print(f"  327 km x {k:.1f} kWh/100 = {e:.1f} kWh; koszt energii ~ {cost:.0f} zł (95 zł SC + reszta 0,80 zł/kWh)")
print("  kilometrówka jako przybliżenie kosztu: 327 x 1,15 =", round(327 * 1.15, 2), "zł")
print("Tesla: kontrola ciągłości licznika Tessie:", 12400 + 94 == 12494, 12494 + 96 == 12590,
      12590 + 85 == 12675, 12675 + 86 == 12761, 12761 + 162 == 12923, 12923 + 165 == 13088,
      13088 + 15 == 13103, 13103 + 15 == 13118)
