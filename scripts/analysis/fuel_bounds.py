"""Bilans baku Octavii: ile litrów z kart NIE mogło fizycznie trafić do auta.

Model: poziom paliwa L w baku, 0 <= L <= pojemność. Między tankowaniami auto zużywa
km * spalanie. Szukamy maksymalnej ilości paliwa, które MOGŁO trafić do baku
(najkorzystniejszy wariant dla użytkowników) -> reszta to dolna granica "nadwyżki".

Uwagi do interpretacji:
- Wynik łączny jest jednoznaczny, ale rozkład "per tankowanie" w scenariuszach A/B to tylko JEDNO
  z wielu optymalnych rozwiązań LP. Nie wolno na jego podstawie przypisywać nadwyżki do paragonu ani osoby.
- W scenariuszach C/D (do pełna) lista ma 4 pozycje: tankowania 2-5 (pierwsze napełnia bak do pełna).
- Uruchomienie: python3 scripts/analysis/fuel_bounds.py (wymaga: pip install scipy)
"""
from scipy.optimize import linprog

PRICE = 6.10
# tankowania: (opis, litry)
FILLS = [("03.11 08:10 Orlen Rzeszów", 38), ("07.11 10:15 Shell Kraków", 52),
         ("10.11 07:50 Orlen Rzeszów", 35), ("12.11 15:30 Orlen Tarnów", 41),
         ("13.11 21:10 Orlen Rzeszów", 48)]
# km między kolejnymi tankowaniami (wariant bazowy: Kraków w połowie luki 330 km,
# Tarnów w połowie trasy 170 km)
KM_BASE = [190 + 35 + 190 + 165, 165 + 170, 190 + 85, 85 + 20]
# wariant "konserwatywny": cała trasa do Tarnowa i z powrotem (170 km) liczona PRZED tankowaniem 12.11
# (więcej miejsca w baku przy 12.11, mniej km między 12.11 a 13.11). Kraków zostaje w połowie luki:
# przy 7,5 l/100 auto nie przejechałoby 745 km na jednym baku 55 l, więc wariant "całe 330 km przed
# Krakowem" jest fizycznie niespójny (model LP zwraca wtedy brak rozwiązania).
KM_CONS = [190 + 35 + 190 + 165, 165 + 170, 190 + 170, 20]


def min_diverted(cap, c, km, fill_to_full=False):
    n = len(FILLS)
    f = [l for _, l in FILLS]
    if fill_to_full:
        # pierwsze tankowanie do pełna, każde kolejne do pełna
        level, out = cap, []
        for i in range(1, n):
            level -= km[i - 1] * c
            room = cap - level
            out.append(max(0.0, f[i] - room))
            level = cap
        return sum(out), out
    # LP: zmienne x_0..x_{n-1} (litry, które trafiły do baku), L0 (poziom przed 1. tankowaniem)
    # max sum x  <=>  min -sum x
    cost = [-1.0] * n + [0.0]
    A, b = [], []
    for k in range(n):
        # poziom przed tankowaniem k: L0 + sum_{j<k} x_j - c*sum_{j<k} km_j >= 0
        row = [(-1.0 if j < k else 0.0) for j in range(n)] + [-1.0]
        A.append(row); b.append(-c * sum(km[:k]) if k else 0.0)
        # poziom po tankowaniu k: L0 + sum_{j<=k} x_j - c*sum_{j<k} km_j <= cap
        row = [(1.0 if j <= k else 0.0) for j in range(n)] + [1.0]
        A.append(row); b.append(cap + c * sum(km[:k]))
    bounds = [(0, fl) for fl in f] + [(0, cap)]
    res = linprog(cost, A_ub=A, b_ub=b, bounds=bounds, method="highs")
    assert res.success, res.message
    x = res.x[:n]
    return sum(f) - sum(x), [fl - xi for fl, xi in zip(f, x)]


print("Łącznie zatankowano:", sum(l for _, l in FILLS), "l =", round(sum(l for _, l in FILLS) * PRICE, 2), "zł")
print("Km między 1. a ostatnim tankowaniem:", sum(KM_BASE), "(kontrola: 46465-45170 =", 46465 - 45170, ")")
print()
print(f"{'scenariusz':52} {'nadwyżka l':>10} {'zł':>8}")
for name, cap, c, km, full in [
    ("A najkorzystniejszy: bak 55 l, 7,5 l/100, km konserw.", 55, 0.075, KM_CONS, False),
    ("A' bak 55 l, 7,5 l/100, km bazowe", 55, 0.075, KM_BASE, False),
    ("B bazowy: bak 50 l, 6,5 l/100, dowolny poziom startowy", 50, 0.065, KM_BASE, False),
    ("C praktyka 'do pełna': bak 50 l, 6,5 l/100", 50, 0.065, KM_BASE, True),
    ("D pesymistyczny: do pełna, bak 50 l, 6,0 l/100", 50, 0.060, KM_BASE, True),
]:
    tot, per = min_diverted(cap, c, km, full)
    print(f"{name:52} {tot:10.1f} {tot * PRICE:8.0f}   per tankowanie: {[round(float(p), 1) for p in per]}")

print()
for cap in (50, 55):
    print(f"Spalanie, przy którym nadwyżka znika (bak {cap} l): "
          f"{(214 - cap) / 1295 * 100:.1f} l/100 km (norma 6,5)")
print()
# Okna: dolna granica dla pary 12.11+13.11 (bak 55, 7,5 l/100, km konserwatywne: 20 km)
for cap, c, km45 in [(50, 0.065, 105), (55, 0.075, 105), (55, 0.075, 20)]:
    print(f"Okno 12.11+13.11 (bak {cap}, {c*100:.1f} l/100, {km45} km między): "
          f"{89 - cap - km45 * c:.1f} l nie mogło trafić do baku")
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
