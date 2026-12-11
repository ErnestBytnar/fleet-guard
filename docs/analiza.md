# Fleet Guard: analiza (część 1)

Oznaczenia: **[F]** fakt z danych zadania (albo obliczenie wyłącznie z nich), **[I]** interpretacja,
**[Z]** założenie. Obliczenia odtwarza skrypt `scripts/analysis/fuel_bounds.py`.
Osoby wymieniam jako dane źródłowe (rezerwacja, podpis na paragonie), a nie jako sprawców.

## 1. Co się stało

### 1.1 Octavia: oś czasu (rezerwacje + karta paliwowa)

| Kiedy | Zdarzenie | Licznik (km) | Obserwacja |
|---|---|---|---|
| pon 02.11 08:00–12:30 | rez. Anna K., klient w Tarnowie | 45 000 → 45 170 (170) | 170 = 2 × 85 km [F] |
| wt 03.11 08:10 | karta: 38 l, Orlen Rzeszów, podpis Tomasz R. | | w trakcie rezerwacji [F] |
| wt 03.11 08:00–16:00 | rez. Tomasz R., oddział | 45 170 → 45 360 (190) | |
| czw 05.11 09:00–11:00 | rez. Ewa S., klient w Rzeszowie | 45 360 → 45 395 (35) | |
| pt 06.11 12:00–18:00 | rez. Tomasz R., oddział | 45 395 → 45 585 (190) | |
| **sob 07.11 10:15** | **karta: 52 l, Shell Kraków, podpis Tomasz R.** | | **brak rezerwacji, portiernia zamknięta** [F] |
| **06.11 18:00 → 09.11 08:00** | **brak rezerwacji** | **45 585 → 45 915 (330)** | luka [F]; 330 = 2 × 165 km Rzeszów–Kraków [I] |
| pon 09.11 08:00–13:00 | rez. Anna K., klient w Tarnowie | 45 915 → 46 085 (170) | |
| wt 10.11 07:50 | karta: 35 l, Orlen Rzeszów, podpis Marek W. | | 10 min przed rezerwacją [F] |
| wt 10.11 08:00–17:00 | rez. Marek W., oddział | 46 085 → 46 275 (190) | |
| czw 12.11 08:00–16:00 | rez. Tomasz R., klient w Tarnowie | 46 275 → 46 445 (170) | |
| **czw 12.11 15:30** | **karta: 41 l, Orlen Tarnów, podpis Tomasz R.** | | w trakcie rezerwacji, miejsce zgodne z celem [F] |
| pt 13.11 10:00–12:00 | rez. Ewa S., urząd w Rzeszowie | 46 445 → 46 465 (20) | |
| **pt 13.11 21:10** | **karta: 48 l, Orlen Rzeszów, podpis Tomasz R.** | | **poza rezerwacją, 9 h po zwrocie** [F] |

Każdy wiersz arkusza jest wewnętrznie spójny; luka leży **między** wierszami, dlatego „przebieg w arkuszu
wygląda normalnie” [I]: suma km z rezerwacji to 1135, z licznika 1465 [F]. Na 1465 km przy 6,5 l/100
auto potrzebuje ok. 95 l (581 zł); na karcie jest 214 l (1305,40 zł), czyli 2,25 × więcej [F].

### 1.2 Bilans baku

**Model.** Bak traktuję jak zbiornik: przed każdym tankowaniem poziom ≥ 0 l, po tankowaniu ≤ pojemność,
między tankowaniami ubywa `km × spalanie`. Poziom startowy jest nieznany. Program liniowy szuka
**największej** ilości paliwa, która mogła fizycznie trafić do baku (wariant najkorzystniejszy dla
kierowców); reszta z 214 l to **dolna granica** litrów, które nie trafiły do Octavii.
Km między tankowaniami (1295 km łącznie, w tym luka 330 km): 580 / 335 / 275 / 105 [F, Z5].

**Sprawdzenie ręczne (scenariusz B).** Paliwo wlane do baku = spalone + zmiana poziomu
≤ 1295 × 0,065 + 50 = 84,2 + 50 = 134,2 l, więc nadwyżka ≥ 214 − 134,2 = **79,8 l** [F przy Z1–Z2].

| Scenariusz | Bak | Spalanie | Sposób tankowania | Nadwyżka | Wartość |
|---|---|---|---|---|---|
| A najkorzystniejszy | 55 l | 7,5 l/100 | dowolny | 67,4 l | 411 zł |
| B bazowy | 50 l | 6,5 l/100 | dowolny | 79,8 l | 487 zł |
| C „do pełna” | 50 l | 6,5 l/100 | każde do pełna | 91,8 l | 560 zł |
| D pesymistyczny | 50 l | 6,0 l/100 | każde do pełna | 98,3 l | 600 zł |

**Paliwo, które nie trafiło do Octavii: 67–98 l, czyli 411–600 zł.** Nadwyżka znika dopiero przy
spalaniu 12,7 l/100 km (bak 55 l: 12,3), czyli prawie dwukrotności normy [F].

**Okno 12.11 15:30 – 13.11 21:10** to najmocniejszy pojedynczy wynik, bo zależy tylko od pojemności
i spalania: 41 + 48 = 89 l przy ok. 105 km jazdy (powrót z Tarnowa 85 km + 20 km), więc co najmniej
89 − 50 − 105 × 0,065 = **32,2 l** (bak 55 l, 7,5 l/100: **26,1 l**) nie zmieściło się w baku [F przy Z1, Z2, Z4].

Czego model **nie** mówi: rozkład nadwyżki na poszczególne paragony w scenariuszach A i B to jedno
z wielu równoważnych rozwiązań, więc nie wskazuje paragonu ani osoby. Twarde są suma i okno 12–13.11.
Model nie odróżnia też „paliwo trafiło gdzie indziej” od „licznik zaniżony” (§2).

### 1.3 Nieprawidłowości: Octavia

1. **Paliwo ponad fizyczną pojemność baku** (67–98 l, okno 12–13.11: co najmniej 26–32 l) [F przy Z1–Z5].
2. **Użycie auta bez rezerwacji 06.11 18:00 – 09.11 08:00:** 330 km w liczniku [F] i transakcja w Krakowie
   w sobotę, gdy portiernia jest zamknięta [F]. Odległość odpowiada podróży Rzeszów–Kraków–Rzeszów [I].
   Same 52 l to słaby sygnał paliwowy: przekraczają pojemność **nominalną** (50 l), ale przy Z1 (ok. 55 l)
   zmieściłyby się w prawie pustym baku [I]. Kraków traktuję głównie jako dowód użycia auta bez rezerwacji.
3. **Tankowanie 13.11 21:10 poza rezerwacją,** 9 h po zwrocie auta, w oknie z pkt 1 [F].
4. **Nie** uznaję za nieprawidłowość tankowania 10.11 07:50 (10 min przed rezerwacją): najprostsze
   wyjaśnienie to tankowanie przed wyjazdem [I]. To przypadek testowy na fałszywy alarm (§4).

Podpis na paragonie to dana z paragonu, a nie dowód tożsamości: PIN zna każdy, kto bierze auto [F],
a dane nie wiążą fizycznej osoby z transakcją [I].

### Założenia (§1)

- **Z1** Pojemność baku 50 l [F]; wariant 55 l, bo do baku zwykle wchodzi więcej niż nominalnie [Z].
- **Z2** Spalanie 6,5 l/100 [F, średnia]; warianty 6,0 i 7,5 l/100 [Z].
- **Z3** Odczyty licznika w arkuszu są prawdziwe [Z]. Wliczenie luki 330 km działa na korzyść kierowców:
  gdyby 45 915 było literówką, km byłoby mniej, a nadwyżka większa.
- **Z4** Po zwrocie 13.11 o 12:00 auto nie przejechało nic przed tankowaniem o 21:10 [Z].
  Do weryfikacji: następny odczyt licznika po 13.11 (nie mamy go).
- **Z5** Tankowanie w Krakowie w połowie luki 330 km, w Tarnowie w połowie trasy 170 km [Z].
  Wariant „całe 330 km przed Krakowem” jest fizycznie niemożliwy (745 km na jednym baku).
