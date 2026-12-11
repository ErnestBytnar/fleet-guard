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
Km między tankowaniami (1295 km łącznie, w tym luka 330 km): 580 / 335 / 275 / 105 [F, ZAŁ-5].

**Sprawdzenie ręczne (scenariusz B).** Paliwo wlane do baku = spalone + zmiana poziomu
≤ 1295 × 0,065 + 50 = 84,2 + 50 = 134,2 l, więc nadwyżka ≥ 214 − 134,2 = **79,8 l** [F przy ZAŁ-1–ZAŁ-2].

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
89 − 50 − 105 × 0,065 = **32,2 l** (bak 55 l, 7,5 l/100: **26,1 l**) nie zmieściło się w baku [F przy ZAŁ-1, ZAŁ-2, ZAŁ-4].

Czego model **nie** mówi: rozkład nadwyżki na poszczególne paragony w scenariuszach A i B to jedno
z wielu równoważnych rozwiązań, więc nie wskazuje paragonu ani osoby. Twarde są suma i okno 12–13.11.
Model nie odróżnia też „paliwo trafiło gdzie indziej” od „licznik zaniżony” (§2).

### 1.3 Nieprawidłowości: Octavia

1. **Paliwo ponad fizyczną pojemność baku** (67–98 l, okno 12–13.11: co najmniej 26–32 l) [F przy ZAŁ-1–ZAŁ-5].
2. **Użycie auta bez rezerwacji 06.11 18:00 – 09.11 08:00:** 330 km w liczniku [F] i transakcja w Krakowie
   w sobotę, gdy portiernia jest zamknięta [F]. Odległość odpowiada podróży Rzeszów–Kraków–Rzeszów [I].
   Same 52 l to słaby sygnał paliwowy: przekraczają pojemność **nominalną** (50 l), ale przy ZAŁ-1 (ok. 55 l)
   zmieściłyby się w prawie pustym baku [I]. Kraków traktuję głównie jako dowód użycia auta bez rezerwacji.
3. **Tankowanie 13.11 21:10 poza rezerwacją,** 9 h po zwrocie auta, w oknie z pkt 1 [F].
4. **Nie** uznaję za nieprawidłowość tankowania 10.11 07:50 (10 min przed rezerwacją): najprostsze
   wyjaśnienie to tankowanie przed wyjazdem [I]. To przypadek testowy na fałszywy alarm (§4).

Podpis na paragonie to dana z paragonu, a nie dowód tożsamości: PIN zna każdy, kto bierze auto [F],
a dane nie wiążą fizycznej osoby z transakcją [I].

### 1.4 Przedział strat: Octavia

Paliwo, które nie trafiło do auta: **411–600 zł** (§1.2). Przejazd 330 km bez rezerwacji wyceniam od 0 zł
(gdyby okazał się uzgodnionym wyjazdem służbowym bez wpisu, §2) przez paliwo 330 × 6,0–7,5 l/100 =
19,8–24,8 l = **121–151 zł** [F przy ZAŁ-2] do **380 zł** jako górnej granicy: 330 km × 1,15 zł/km
(„kilometrówka”, stawka za użycie auta prywatnego, tylko przybliżenie pełnego kosztu km, zawiera paliwo) [Z].

To nie jest podwójne liczenie: bilans baku traktuje paliwo na 330 km jako zużyte w aucie, więc jego
prywatne użycie jest osobną stratą. Kontrola (B): paliwo niezużyte na jazdy z rezerwacją =
214 − (965 × 0,065 + 50) = 101,3 l, a suma składników 79,8 + 21,4 = 101,2 l [F].

| Scenariusz | Paliwo poza autem + przejazd 330 km | Kwota |
|---|---|---|
| A | 67,4 + 24,8 l | 562 zł |
| B bazowy | 79,8 + 21,4 l | **618 zł** |
| C | 91,8 + 21,4 l | 691 zł |
| D + kilometrówka (górna granica) | 600 + 380 zł | 980 zł |

**Octavia: 411–980 zł, wariant bazowy ok. 620 zł.**

### 1.5 Tesla: arkusz kontra Tessie

| Dzień | Arkusz | Tessie | Wniosek |
|---|---|---|---|
| pon 16.11, Ewa S. 08–15 | 12 400 → 12 590 | 94 + 96 km, licznik 12 590 | zgodne [F] |
| pon 16.11 15:10 | — | ładowarka firmowa, 36 kWh, 28,80 zł | ładowanie w firmie, bez znaczenia dla alertów [I] |
| wt 17.11, Tomasz R. 09–17 | 12 590 → 12 760 | 85 + 86 km, licznik 12 761 | 1 km różnicy: zaokrąglenie [I] |
| **wt 17.11 20:30 – śr 18.11 09:05** | **brak rezerwacji** | **Rzeszów → Kraków 162 km; Supercharger Kraków 22:20, 38 kWh, 95 zł; Kraków → Rzeszów 165 km** | **327 km i ładowanie poza firmą bez rezerwacji** [F] |
| czw 19.11, Anna K. 08–12 | **start 12 760**, koniec 12 790 | 15 + 15 km, licznik 13 088 → 13 118 | km zgodne (30), **start zaniżony o 328 km** [F] |

- Arkusz ukrywa 327 km [F]. 19.11 wpisano jako start wartość końcową z poprzedniego wiersza zamiast stanu
  z auta [I]. Ta sama słabość ręcznego wpisu ukryła lukę w Octavii.
- **Którym danym ufać:** licznikowi i czasom z Tessie. Pochodzą z auta, są ciągłe (8/8 kontroli
  `licznik_poprzedni + km = licznik`) i trudniej je zmienić [I]. Arkusz zostaje źródłem tego, kto zamierzał
  jechać i po co. **Tessie nie mówi, kto prowadził** [F].
- Wieczorem 17.11 portiernia była prawdopodobnie zamknięta [ZAŁ-8], a Teslę otwiera też klucz w telefonie.
  Wiemy tylko, że klucz na stałe ma Tomasz R., nie wiemy, kto jeszcze [F]. To wskazuje dane do zebrania
  (lista kluczy, logi portierni), a nie osobę.
- **Koszt:** energia na 327 km to 49–62 kWh [ZAŁ-6]. Supercharger dał 38 kWh za 95 zł (2,50 zł/kWh),
  resztę ładowarka firmowa po 0,80 zł/kWh: **104–114 zł** [ZAŁ-7]. Górna granica, czyli kilometrówka
  jako przybliżenie: 327 × 1,15 = **376 zł**. Gdyby przejazd był uzgodniony: 0 zł.

### 1.6 Suma strat (oba auta)

| | Dolna granica | Wariant bazowy | Górna granica |
|---|---|---|---|
| Octavia: paliwo poza autem | 411 zł | 487 zł | 600 zł |
| Octavia: przejazd 330 km | 0 zł | 131 zł | 380 zł |
| Tesla: przejazd 327 km | 0 zł | 114 zł | 376 zł |
| **Razem** | **411 zł** | **ok. 730 zł** | **ok. 1360 zł** |

Dolna granica zakłada, że oba przejazdy bez rezerwacji były uzgodnione. Nawet wtedy zostaje 411 zł paliwa,
które fizycznie nie mogło trafić do Octavii. Górna granica wycenia przejazdy kilometrówką (przybliżenie).

### Założenia (§1)

- **ZAŁ-1** Pojemność baku 50 l [F]; wariant 55 l, bo do baku zwykle wchodzi więcej niż nominalnie [Z].
- **ZAŁ-2** Spalanie 6,5 l/100 [F, średnia]; warianty 6,0 i 7,5 l/100 [Z].
- **ZAŁ-3** Odczyty licznika w arkuszu są prawdziwe [Z]. Wliczenie luki 330 km działa na korzyść kierowców:
  gdyby 45 915 było literówką, km byłoby mniej, a nadwyżka większa.
- **ZAŁ-4** Po zwrocie 13.11 o 12:00 auto nie przejechało nic przed tankowaniem o 21:10 [Z].
  Do weryfikacji: następny odczyt licznika po 13.11 (nie mamy go).
- **ZAŁ-5** Tankowanie w Krakowie w połowie luki 330 km, w Tarnowie w połowie trasy 170 km [Z].
  Wariant „całe 330 km przed Krakowem” jest fizycznie niemożliwy (745 km na jednym baku).
- **ZAŁ-6** Zużycie Tesli 15–18,9 kWh/100 km [Z]; 18,9 to kalibracja z 16.11 (36 kWh / 190 km) przy założeniu,
  że ładowanie uzupełniło dokładnie energię zużytą tego dnia.
- **ZAŁ-7** Supercharger obciąża konto firmy [Z].
- **ZAŁ-8** Portiernia nie wydaje kluczy wieczorem w dni robocze [Z]; zadanie podaje tylko, że jest zamknięta
  w weekendy.

## 2. Alternatywne wyjaśnienia

Dla każdej nieprawidłowości szukam wyjaśnień, które nie wskazują konkretnej osoby, i danych, które je
potwierdzą albo wykluczą.

**N1. Paliwo ponad pojemność baku (67–98 l; okno 12–13.11: ≥ 26 l)**

| Wyjaśnienie | Co potwierdzi albo wykluczy |
|---|---|
| Kartą Octavii zatankowano inne auto firmowe (pomylone karty); firma nie traci paliwa, tylko źle je rozlicza | transakcje i liczniki dwóch pozostałych aut |
| Błąd stacji lub rozliczenia (podwójne obciążenie, zła ilość) | szczegóły od operatora kart: dystrybutor, rodzaj paliwa, czas autoryzacji; faktura zbiorcza |
| Paliwo do kanistra na potrzeby firmy | administracja, ewidencja sprzętu |
| Rodzaj paliwa niezgodny z autem | szczegóły transakcji; niezgodność przesądza, że paliwo nie trafiło do Octavii |
| Karta użyta przez osobę spoza kierowców (PIN mógł wyjść poza krąg kierowców) | miejsce przechowywania karty; monitoring stacji |
| Wyciek lub usterka (potrzebne spalanie 12,7 l/100) | **komputer pokładowy** (średnie spalanie), serwis; wyciek ok. 30 l w półtora dnia byłby zauważalny [I] |
| Licznik w arkuszu zaniżony, auto jechało więcej | **komputer pokładowy**, odczyt licznika z auta, historia serwisowa; nie wyjaśnia okna 12–13.11 bez ponad 600 km jazdy po 13.11 12:00 |

Komputer pokładowy rozstrzyga dwie rzeczy naraz: średnia ok. 6,5 l/100 wyklucza usterkę i „wyższe spalanie”,
a średnia ok. 12–13 l/100 wskazuje usterkę albo niezapisane kilometry [I].

**N2. 330 km bez rezerwacji, transakcja w Krakowie w sobotę**

| Wyjaśnienie | Co potwierdzi albo wykluczy |
|---|---|
| Uzgodniony wyjazd służbowy bez wpisu | delegacja, kalendarz, zgoda przełożonego, faktury (hotel, parking) |
| Kluczyki nie wróciły po 06.11, auto wziął ktoś inny | rejestr portierni (kto pobrał i oddał kluczyki 06.11) |
| Literówka w odczycie 09.11 (45 915) | częściowo wykluczona [F]: kolejne odczyty ciągną się od 45 915; **historia wersji arkusza** (kto i kiedy wpisał tę wartość, czy była zmieniana) |
| Karta użyta w Krakowie bez auta | miejsce przechowywania karty; wtedy 330 km i Kraków to dwie sprawy |

**N3. Tankowanie 13.11 21:10 poza rezerwacją**

| Wyjaśnienie | Co potwierdzi albo wykluczy |
|---|---|
| Kartą Octavii zatankowano inne auto firmowe | transakcje innych kart tego wieczoru, liczniki innych aut |
| Na paragonie czas rozliczenia, a nie tankowania | czas autoryzacji od operatora kart |
| Auto wzięte po zwrocie na nieopisane zadanie służbowe | rejestr portierni, następny odczyt licznika po 13.11 (ZAŁ-4) |

**T1. Tesla: 327 km i Supercharger 17–18.11 bez rezerwacji**

| Wyjaśnienie | Co potwierdzi albo wykluczy |
|---|---|
| Uzgodniony wyjazd (np. spotkanie w Krakowie 18.11 rano); z kluczem w telefonie nikt nie idzie do portierni, więc łatwo pominąć wpis | delegacja, kalendarz, zgoda przełożonego |
| Jechała inna osoba z kluczem w telefonie albo kartą-kluczem | lista kluczy sparowanych z autem, rejestr wydań karty-klucza; czy Tesla/Tessie zapisuje użyty klucz [Z, do sprawdzenia] |

**T2. Tesla 19.11: start zaniżony o 328 km.** Najprostsze wyjaśnienie to przepisanie wartości z poprzedniego
wiersza zamiast odczytu z auta, czyli błąd procesu [I]. Potwierdzi lub wykluczy to **historia wersji arkusza**
(kto i kiedy wpisał 12 760, czy wartość była zmieniana) i rozmowa o sposobie wypełniania arkusza.

**Wniosek [I]:** żadne pojedyncze niewinne wyjaśnienie nie tłumaczy wszystkiego. Pomylone karty wyjaśniają
N1 i N3, ale nie 330 km; uzgodniony wyjazd wyjaśnia N2 i T1, ale nie okno 12–13.11. Potrzebne są dane
z kilku źródeł, a nie rozmowa z jedną osobą.

**Kolejność zbierania (szczegóły w §3):**
1. monitoring stacji: nagrania znikają najszybciej, często po kilku dniach lub tygodniach [Z];
2. komputer pokładowy Octavii: zdjęcie średniego spalania i licznika, zanim ktoś go wyzeruje (każda jazda rozmywa średnią);
3. historia wersji arkusza: eksport, zanim ktoś zmieni wpisy;
4. szczegóły transakcji od operatora kart;
5. rejestr portierni;
6. transakcje i liczniki pozostałych aut;
7. lista kluczy Tesli;
8. dopiero potem rozmowy.

## 3. Plan dalszego postępowania

**Zespół** (wiedzą tylko ci, którzy muszą): prezes (zleceniodawca), kadry (prawo pracy, RODO), księgowość
(kwoty i dokumenty), inspektor ochrony danych, jeśli jest. Osoby wymienione w danych nie wchodzą do zespołu
i nie dostają informacji przed rozmową.

**Dzień 0: zabezpieczenie dowodów** (kopie z datą i nazwiskiem zabezpieczającego; oryginałów nie zmieniamy):
1. Prośba do stacji (Shell Kraków 07.11, Orlen Tarnów 12.11, Orlen Rzeszów 13.11) o zabezpieczenie nagrań.
   Wydają je zwykle tylko policji, ale zabezpieczyć mogą na prośbę firmy [Z].
2. Zdjęcie komputera pokładowego Octavii (średnie spalanie, licznik).
3. Eksport historii wersji arkusza.
4. Od operatora kart: transakcje **wszystkich trzech kart** z dystrybutorem, rodzajem paliwa i czasem autoryzacji.
5. Kopia rejestru portierni za 02–19.11.
6. Tesla: jednorazowy eksport z Tessie tylko dla przejazdów 17–18.11: **miejsce startu i końca, bez trasy GPS**.
   Przechowywany osobno, dostęp tylko dla zespołu, usuwany po zamknięciu sprawy; podstawa i zakres w notatce.

**Dzień 0–1: zabezpieczenia dla wszystkich**, nie wobec jednej osoby: nowy PIN kart, limity u operatora
(litry na transakcję, rodzaj paliwa) [Z: jeśli operator je oferuje], przegląd kluczy Tesli w telefonach,
obowiązek wpisu licznika z auta.

**Dni 1–7: analiza** danych według §2; wyniki zapisane neutralnie („karta X, transakcja Y, dane Z”).

**Potem: rozmowy wyjaśniające** z osobami powiązanymi z danymi, przy udziale kadr, z protokołem. Osoba widzi
dane i może się do nich odnieść. Pytamy o fakty („czy wiesz, gdzie była karta 07.11?”), nie o winę.

**Termin** [Z, do potwierdzenia przez prawnika]: rozwiązanie umowy bez wypowiedzenia z winy pracownika jest
możliwe w ciągu miesiąca od uzyskania wiadomości o okolicznościach (art. 52 § 2 KP), więc zbieranie danych
ma trwać dni, nie tygodnie. Analiza nie przesądza o takich krokach; chodzi o to, by żadna opcja nie przepadła
przez zwłokę. Decyzję (zamknięcie sprawy jako błąd procesu, rozliczenie, postępowanie dyscyplinarne,
zawiadomienie policji) podejmuje zarząd po zebraniu danych.

**Czego nie robić:** konfrontować przed zabezpieczeniem danych; mówić o podejrzeniach innym pracownikom;
wnioskować z samego podpisu na paragonie; blokować karty lub klucza jednej osobie (sygnał oskarżenia);
instalować ukrytych lokalizatorów lub kamer, sprawdzać prywatnych profili i telefonów; potrącać z pensji bez
pisemnej zgody (art. 91 KP [Z]); zmieniać danych źródłowych; wysyłać danych osobowych do zewnętrznych
narzędzi, także AI.

**Prywatność:** podstawa to prawnie uzasadniony interes pracodawcy, czyli ochrona mienia (art. 6 ust. 1 lit. f
RODO). Tylko dane z 02–19.11 i tylko o tych autach; lokalizacja Tesli jednorazowo i poza aplikacją; dostęp
tylko dla zespołu; przechowywanie do zamknięcia sprawy i ewentualnych roszczeń [Z].
**Trzeba sprawdzić, czy pracownicy wiedzą, że Tessie zbiera dane o przejazdach Tesli.** Jeśli nie, te dane
mogą zostać podważone jako dowód, a samo ich zbieranie wymaga uporządkowania.
Na przyszłość: przed uruchomieniem aplikacji pracownicy dostają informację o celu, zakresie i sposobie
zbierania danych, 2 tygodnie wcześniej, w regulaminie pracy (art. 22³ KP [Z]).

## Tesla: przechowywanie danych i dostęp

**Przechowujemy:** czas startu i końca przejazdu, km, licznik przed i po, czas i kWh ładowania, koszt,
**typ** ładowarki (firmowa / Supercharger / inna; potrzebny do stawki i do reguły alertu).
**Odrzucamy przy mapowaniu:** współrzędne, adresy i nazwy miejsc, przebieg trasy, prędkości, historię
poziomu baterii, dane kabiny i Sentry. Każdy alert (przejazd bez rezerwacji, ładowanie poza firmą bez
rezerwacji, rozbieżność licznika) da się wyliczyć z czasu, km i typu ładowarki. Lokalizacja nie jest do tego
potrzebna, a ujawnia życie prywatne (RODO: minimalizacja, ograniczenie celu). Koszt: aplikacja nie pokaże,
że auto było w Krakowie. W dochodzeniu dane zostają w Tessie i można je zabezpieczyć jednorazowo,
z udokumentowaną podstawą (§3).

**Zmiany w dostępie:**
- klucz w telefonie tylko dla imiennie wskazanych osób, z uzasadnieniem i przeglądem raz w miesiącu;
- alert następnego dnia za przejazd bez rezerwacji (tolerancja ±30 min) i za ładowanie **poza firmą**
  bez rezerwacji; ładowanie na firmowej ładowarce nigdy nie daje alertu (sam przejazd i tak jest sprawdzany);
- licznik Tesli z API, nie z ręcznego wpisu;
- regulamin użycia prywatnego (dozwolone za zgodą i rozliczeniem albo zakazane) to decyzja firmy, a nie aplikacji.
  Brak takiej zasady to także możliwe niewinne wyjaśnienie (§2).
