# Fleet Guard: analiza (część 1)

**[F]** fakt z danych zadania lub obliczenie z nich, **[I]** interpretacja, **[Z]** założenie (ZAŁ-n w §1.5). Obliczenia:
`scripts/analysis/fuel_bounds.py`. Osoby to dane źródłowe (rezerwacja, podpis), nie sprawcy.

## 1. Co się stało

### 1.1 Octavia: zdarzenia spoza arkusza

| Kiedy | Zdarzenie (karta paliwowa) | Obserwacja |
|-------------------|---------------------------------------|----------------------------------------------|
| sob 07.11 10:15 | 52 l, Shell Kraków, podpis Tomasz R. | brak rezerwacji, portiernia zamknięta [F] |
| 06.11 18:00–09.11 08:00 | licznik 45 585 → 45 915 | 330 km bez rezerwacji [F] = 2 × 165 km do Krakowa [I] |
| wt 10.11 07:50 | 35 l, Orlen Rzeszów, podpis Marek W. | 10 min przed rezerwacją (przed wyjazdem [I]): **bez alertu** |
| czw 12.11 15:30 | 41 l, Orlen Tarnów, podpis Tomasz R. | w trakcie rezerwacji (46 275 → 46 445) [F] |
| pt 13.11 21:10 | 48 l, Orlen Rzeszów, podpis Tomasz R. | poza rezerwacją, 9 h po zwrocie (46 465) [F] |

Pozostałe wiersze są spójne (03.11 08:10, 38 l: w trakcie rezerwacji). Luka leży **między** wierszami, więc
„przebieg w arkuszu wygląda normalnie” [I]: rezerwacje 1135 km, licznik 1465 km. Na 1465 km przy 6,5 l/100 auto
potrzebuje ok. 95 l (581 zł); na karcie jest 214 l (1305,40 zł), czyli 2,25 × więcej [F].

### 1.2 Bilans baku

W baku jest zawsze 0 l – pojemność; między tankowaniami ubywa `km × spalanie`. Program liniowy szuka
**największej** ilości paliwa, która mogła trafić do baku (najkorzystniej dla kierowców); reszta z 214 l to
**dolna granica** paliwa poza Octavią. Licznik w chwili tankowania
to **zakres z rejestru** (w trakcie rezerwacji: start–koniec; poza nią: ostatni zwrot–następny start) [F]; tyle
samo wie aplikacja, więc reguła R-01 (§4) daje te same liczby. Ręcznie (B): do baku weszło ≤ 1295 × 0,065 + 50 =
84,2 + 50 = 134,2 l, więc nadwyżka ≥ 214 − 134,2 = **79,8 l** [F przy ZAŁ-1, ZAŁ-2].

| Scenariusz | Bak | Spalanie | Tankowanie | Nadwyżka | Wartość |
|----------------------------------|-------|------------|-------------|------------|-----------|
| A najkorzystniejszy | 55 l | 7,5 l/100 | dowolne | **61,9 l** | **377 zł** |
| B bazowy | 50 l | 6,5 l/100 | dowolne | 79,8 l | 487 zł |
| C (km przy ZAŁ-5) | 50 l | 6,5 l/100 | do pełna | 91,8 l | 560 zł |
| D pesymistyczny (km przy ZAŁ-5) | 50 l | 6,0 l/100 | do pełna | 98,3 l | 600 zł |
| *A przy ZAŁ-5 (porównanie)* | 55 l | 7,5 l/100 | dowolne | *67,4 l* | *411 zł* |

**Paliwo poza Octavią: 62–98 l, czyli 377–600 zł.** Nadwyżka znika dopiero przy 12,7 l/100 km (bak 55 l: 12,3),
prawie dwukrotności normy [F]. **Najmocniejszy wynik: okno 12.11 15:30 – 13.11 21:10.** 41 + 48 = 89 l przy
≤ 190 km według rejestru: co najmniej 89 − 55 − 190 × 0,075 = **19,8 l** (50 l, 6,5 l/100: **26,7 l**) nie
zmieściło się w baku; zmieściłoby się dopiero przy ≥ 453 km [F przy ZAŁ-1, ZAŁ-2, ZAŁ-4]. Przy ZAŁ-5 (tylko
105 km): 26,1–32,2 l. Rozkład nadwyżki na paragony nie jest jednoznaczny, więc nie wskazuje paragonu ani osoby;
model nie odróżnia też „paliwo poza autem” od „km bez zapisu” (§2).

### 1.3 Nieprawidłowości i przedział strat

| Nieprawidłowość | Dolna | Bazowa | Górna |
|----------------------------------------------------------------|------------|------------|------------|
| N1 Octavia: paliwo ponad pojemność baku (§1.2) | 377 zł | 487 zł | 600 zł |
| N2 Octavia: 330 km i transakcja w Krakowie bez rezerwacji | 0 zł | 131 zł | 380 zł |
| N3 Octavia: tankowanie 13.11 21:10 poza rezerwacją | w N1 | w N1 | w N1 |
| T1 Tesla: 327 km i Supercharger bez rezerwacji (§1.4) | 0 zł | 114 zł | 376 zł |
| **Razem** (z niezaokrąglonych litrów) | **377 zł** | **732 zł** | **1355 zł** |

- **Dolna 0 zł** za przejazdy, gdyby były uzgodnione (§2); 377 zł paliwa poza autem zostaje.
- **N2 wycena:** paliwo 330 × 6,0–7,5 l/100 = 19,8–24,8 l = 121–151 zł [ZAŁ-2]; górna granica 330 × 1,15 zł/km =
  379,50 zł („kilometrówka”, stawka za auto prywatne, **tylko przybliżenie** pełnego kosztu; zawiera paliwo) [Z].
  Bez podwójnego liczenia (bilans baku liczy te 330 km jako jazdę). Kontrola (B):
  214 − (965 × 0,065 + 50) = 101,3 l = 79,8 + 21,45 [F]. Octavia łącznie: A 528 zł, B 618 zł, C 691 zł,
  D + kilometrówka 979 zł.
- **52 l w Krakowie** przekracza pojemność **nominalną**, ale przy ZAŁ-1 (55 l) zmieściłoby się w prawie pustym
  baku: słaby sygnał paliwowy [I]. Kraków to przede wszystkim dowód użycia auta bez rezerwacji.
- **Podpis na paragonie** to dana z paragonu, nie dowód tożsamości: PIN zna każdy, kto bierze auto [F].

### 1.4 Tesla: arkusz kontra Tessie

| Dzień | Arkusz | Tessie | Wniosek |
|-------------------|------------------|-----------------------------------|----------------------------|
| 16.11, Ewa S. | 12 400 → 12 590 | 94 + 96 km, 12 590; 15:10 ładowarka firmowa 36 kWh, 28,80 zł | zgodne [F] |
| 17.11, Tomasz R. | 12 590 → 12 760 | 85 + 86 km, 12 761 | 1 km: zaokrąglenie [I] |
| **17.11 20:30–18.11 09:05** | **brak** | **162 + 165 km; Supercharger Kraków 22:20, 38 kWh, 95 zł** | **327 km bez rezerwacji** [F] |
| 19.11, Anna K. | **12 760** → 12 790 | 13 088 → 13 118 (15 + 15 km) | **start zaniżony o 328 km** [F] |

Arkusz ukrywa 327 km: 19.11 wpisano koniec z poprzedniego wiersza zamiast stanu z auta [I]. **Ufamy licznikowi
i czasom z Tessie** (z auta, ciągłe: 8/8 kontroli `licznik_poprzedni + km = licznik`); arkusz mówi, kto zamierzał
jechać i po co. **Tessie nie mówi, kto prowadził** [F]; klucz w telefonie na stałe ma Tomasz R., o innych nie
wiemy [F], a portiernia wieczorem była prawdopodobnie zamknięta [ZAŁ-8]. Koszt 327 km: 49–62 kWh [ZAŁ-6];
Supercharger 38 kWh za 95 zł (2,50 zł/kWh), reszta po 0,80 zł/kWh: 104–114 zł [ZAŁ-7]; górna granica
327 × 1,15 = 376 zł (przybliżenie).

### 1.5 Założenia

- **ZAŁ-1** Bak 50 l [F]; wariant 55 l (zwykle wchodzi więcej niż nominalnie) [Z].
- **ZAŁ-2** Spalanie 6,5 l/100 [F, średnia]; warianty 6,0 i 7,5 l/100 [Z].
- **ZAŁ-3** Odczyty w arkuszu są prawdziwe [Z]; wliczenie luki 330 km działa na korzyść kierowców.
- **ZAŁ-4** Między zwrotem 13.11 12:00 a tankowaniem 21:10 auto nie jechało [Z]; brak następnego odczytu.
- **ZAŁ-5** Kraków w połowie luki 330 km, Tarnów w połowie trasy 170 km [Z]; tylko w porównaniach i scenariuszach C/D.
- **ZAŁ-6** Tesla 15–18,9 kWh/100 km [Z]; 18,9 = 36 kWh / 190 km z 16.11 (ładowanie = zużycie dnia).
- **ZAŁ-7** Supercharger obciąża konto firmy [Z].
- **ZAŁ-8** Portiernia nie wydaje kluczy wieczorem w dni robocze [Z]; zadanie mówi tylko o weekendach.

## 2. Alternatywne wyjaśnienia

| Wyjaśnienie, które nie wskazuje osoby | Dotyczy | Dane, które je potwierdzą albo wykluczą |
|--------------------------------------|-----------|---------------------------------------------------|
| Pomylone karty: paliwo w innym aucie firmowym (strata tylko księgowa) | N1, N3 | transakcje i liczniki dwóch pozostałych aut |
| Błąd stacji lub rozliczenia; na paragonie czas rozliczenia | N1, N3 | operator kart: dystrybutor, **rodzaj paliwa** (niezgodny przesądza), czas autoryzacji |
| Paliwo do kanistra na potrzeby firmy | N1 | administracja, ewidencja sprzętu |
| Karta lub PIN poza kręgiem kierowców; karta użyta bez auta | N1, N2 | miejsce przechowywania karty, monitoring stacji |
| Wyciek, usterka albo km bez zapisu | N1 | **komputer pokładowy**: ok. 6,5 l/100 wyklucza, 12–13 l/100 potwierdza; wyciek 20–27 l w 1,5 doby byłby zauważalny; okno wymagałoby ≥ 263 km bez zapisu |
| Uzgodniony wyjazd bez wpisu (klucz w telefonie omija portiernię) | N2, T1 | delegacja, kalendarz, zgoda przełożonego, faktury |
| Kluczyki lub klucz Tesli u innej osoby | N2, N3, T1 | rejestr portierni, lista kluczy Tesli (czy zapisuje użyty klucz [Z]) |
| Błąd wpisu licznika (45 915; 12 760) | N2, T2 | **historia wersji arkusza**; 45 915 częściowo wykluczone: kolejne odczyty ciągną się od niej [F] |

**Wniosek [I]:** żadne pojedyncze niewinne wyjaśnienie nie tłumaczy wszystkiego: pomylone karty nie tłumaczą
330 km, a uzgodniony wyjazd okna 12–13.11. Potrzebne są dane z kilku źródeł.

## 3. Plan dalszego postępowania

**Zespół** (wiedzą tylko ci, którzy muszą): prezes, kadry, księgowość (kwoty), inspektor ochrony danych. Osoby
z danych nie wchodzą do zespołu i nie są informowane przed rozmową.

**Dzień 0: zabezpieczenie** (kopie z datą i osobą; oryginały bez zmian), od najszybciej znikających:

1. prośba o zabezpieczenie nagrań: Shell Kraków 07.11, Orlen Tarnów 12.11, Orlen Rzeszów 13.11 [Z];
2. zdjęcie komputera pokładowego Octavii (średnie spalanie, licznik), zanim ktoś go wyzeruje;
3. eksport historii wersji arkusza;
4. od operatora: transakcje **wszystkich trzech kart** (dystrybutor, rodzaj paliwa, czas autoryzacji);
5. rejestr portierni 02–19.11, liczniki pozostałych aut, lista kluczy Tesli;
6. Tessie: jednorazowo dla przejazdów 17–18.11 **tylko miejsce startu i końca**, bez trasy GPS; osobno, dostęp
   tylko dla zespołu, usuwane po zamknięciu sprawy.

**Dzień 0–1, dla wszystkich, nie wobec jednej osoby:** nowy PIN, limity u operatora [Z], przegląd kluczy Tesli,
licznik wpisywany z auta. **Dni 1–7:** analiza według §2, zapis neutralny („karta X, transakcja Y”). **Potem:**
rozmowy z osobami powiązanymi, przy kadrach, z protokołem; osoba widzi dane i może się odnieść; pytamy o fakty.
**Termin** [Z, prawnik]: rozwiązanie umowy z winy pracownika tylko w ciągu miesiąca od uzyskania wiadomości
(art. 52 § 2 KP), więc zbieranie danych trwa dni. Decyzję podejmuje zarząd.

**Nie robimy:** konfrontacji przed zabezpieczeniem danych; rozmów o podejrzeniach z innymi; wniosków z samego
podpisu; blokady karty lub klucza jednej osobie; ukrytych lokalizatorów, kamer, sprawdzania prywatnych profili;
potrąceń bez pisemnej zgody (art. 91 KP [Z]); zmian danych źródłowych; danych osobowych w AI.

**Prywatność:** podstawa: uzasadniony interes pracodawcy (art. 6 ust. 1 lit. f RODO); tylko 02–19.11 i te auta;
dostęp tylko zespołu; przechowywanie do zamknięcia sprawy i roszczeń [Z]. **Trzeba sprawdzić, czy pracownicy
wiedzą, że Tessie zbiera dane o przejazdach;** jeśli nie, te dane mogą zostać podważone jako dowód. Przed
startem aplikacji: informacja o celu i zakresie 2 tygodnie wcześniej (art. 22³ KP [Z]).

## 4. Reguły wykrywania

Progi tolerancyjne jak scenariusz A: bak 55 l, 7,5 l/100, ±30 min wokół rezerwacji; rezerwacja utworzona po
zdarzeniu go nie pokrywa (Z-06). Alert dotyczy auta i okresu i wskazuje dane źródłowe.

| Reguła | Warunek | Alert w danych z zadania | Bez alertu; ryzyko fałszywych |
|-------------------|--------------------------|-----------------------------|--------------------------|
| R-01 Paliwo > pojemność | bilans baku jak §1.2 A; jeden alert na auto i okres | Octavia 03–13.11 **≥ 61,9 l**; okno 12–13.11 ≥ 19,8 l | 52 l (07.11) osobno; pomylone karty |
| R-02 Transakcja bez rezerwacji | > 30 min od rezerwacji | 07.11 10:15; 13.11 21:10 | **10.11 07:50**; tankowanie przed wyjazdem |
| R-03 Spalanie okresowe (niski pr.) | ≥ 3 transakcje, ≥ 500 km, > 1,5 × norma | Octavia 176 l / 1295 km = 13,6 l/100 (próg 9,75) | zima, krótkie trasy, przyczepa |
| R-04 Luka licznika | start − poprzedni koniec > 5 km | Octavia 06→09.11: 330 km | Tesla (wpis przepisany); serwis |
| R-05 Wpis ≠ licznik Tesli | różnica > 2 km | 19.11: 12 760 vs 13 088 | **17.11: 1 km**; jednostka `/state` (mile?) |
| R-06 Przejazd Tesli bez rezerwacji | alert na każdy przejazd > 30 min poza rezerwacją | 17.11 20:30 (162 km); 18.11 07:20 (165 km) | 16.11 08:05, 19.11 08:15; przestawienie auta |
| R-07 Ładowanie poza firmą | ładowarka niefirmowa, > 30 min poza rezerwacją | 17.11 22:20 Supercharger | **16.11 15:10** (firmowa: nigdy) |
| R-08 Karta niezgodna z autem | auto w transakcji ≠ auto karty | brak | wymiana karty bez aktualizacji |

**Golden: 9 alertów** (R-02 i R-06 po dwa). **Odrzucone:** „podpis ≠ osoba z rezerwacji” (podpis nie identyfikuje
osoby); spalanie „na osobę” (tankowań nie da się przypisać, profilowanie); „stacja w innym mieście niż cel”
(cel to wolny tekst).

## 5. Model zagrożeń (12 o priorytecie K i W; pełne 20 w `SECURITY.md`)

| ID | Aktor | Zagrożenie | Pr. | Zabezpieczenie |
|------|----------------|------------------------------------|----|--------------------------------------|
| Z-01 | pracownik | nadaje sobie rolę (tabela, RPC, `user_metadata`) | K | role tylko w `user_roles`, zmiana tylko przez `admin_set_role()` |
| Z-02 | zewnętrzny | logowanie spoza firmy | K | tylko Google; hook domyślnie odrzuca; domena lub zaproszenie |
| Z-09 | admin, klucz secret | edycja dziennika zmian | K | `REVOKE`, triggery blokujące, łańcuch hashy (poza właścicielem bazy) |
| Z-10 | deweloper, zewn. | wyciek secret lub tokenu Tessie (komendy, np. `unlock`; Fleet API): **otwarcie auta** | K | `server-only`, token tylko w nagłówku, procedura wymiany (`SECURITY.md`) |
| Z-03 | pracownik | odczyt cudzych liczników i paliwa | W | RLS: tylko swoje; zajętość przez funkcję zwracającą auto i okres |
| Z-04 | pracownik | fałszywy licznik | W | zgodność z czasem, limit na dobę [Z: 1000 km], Tesla z API; R-04, R-05 |
| Z-06 | pracownik | rezerwacja po fakcie „przykrywa” przejazd | W | brak rezerwacji wstecz [Z: 15 min]; reguły sprawdzają `created_at` |
| Z-07 | admin | zamyka alert bez uzasadnienia lub we własnej sprawie | W | komentarz wymagany; dwie pary oczu (≥ 2 adminów); brak DELETE |
| Z-08 | pracownik, księgowość | wgląd w alerty o innych | W | alerty widzą tylko admin i księgowość |
| Z-11 | zewn., konfiguracja | cron bez sekretu; atrapa Tessie w produkcji | W | `Bearer CRON_SECRET`; atrapa zablokowana w produkcji |
| Z-14 | system, admin | nadmiar danych z Tessie | W | lista dozwolonych pól; brak kolumn na lokalizację |
| Z-19 | deweloper | tabela bez RLS, wołalna funkcja DEFINER, widok bez invokera | W | meta-testy pgTAP w CI z listą dozwolonych funkcji |

## 6. Model danych

**Tabele** (wszystkie z RLS; każda polityka sprawdza `private.is_active_member()`): `vehicles` (pojemność, norma,
VIN), `fuel_cards`, `allowed_domains`, `invitations` (wygasają), `profiles` (`is_active`), `user_roles` (jedna rola
na osobę), `reservations`, `vehicle_usages`, `odometer_readings`, `fuel_imports`, `fuel_transactions`,
`tesla_drives`, `tesla_charges` (`external_id` unique, **bez kolumn na lokalizację**), `sync_runs`, `alerts`
(`dedupe_key` unique), `alert_people`, `audit_log` (`prev_hash`, `hash`).

**Reguły w bazie:**

- rezerwacje: `EXCLUDE USING gist (vehicle_id WITH =, period WITH &&) WHERE (status <> 'cancelled')`; długość
  i liczba przyszłych rezerwacji ≤ [Z]; wcześniejszy zwrot skraca `period` (trigger);
- licznik: trigger z blokadą auta (`FOR UPDATE`) sprawdza zgodność z odczytami wcześniejszymi i późniejszymi
  oraz limit na dobę; bez DELETE; UPDATE tylko przez funkcję admina, a trigger przepuszcza wyłącznie
  `voided_reason` z NULL na tekst;
- transakcja, przejazd, ładowanie należą do osoby przez `reservation_id` rezerwacji utworzonej wcześniej
  (±30 min); poza rezerwacją: tylko admin i księgowość; import robi admin i tylko dopisuje (klucz unikalności [Z: F5]);
- alert: zamknięcie wymaga komentarza; zamykający spoza `alert_people`; brak DELETE;
- `audit_log`: dopisuje tylko trigger; `REVOKE UPDATE, DELETE, TRUNCATE` i triggery blokujące.

| Dane | Pracownik | Księgowość | Admin |
|----------------------------------------------|--------------|--------------|--------------------------|
| zajętość: `vehicle_availability()` (auto + okres) | tak | tak | tak |
| rezerwacje, liczniki, paliwo, przejazdy | swoje | odczyt | pełny, przez dziennik |
| alerty | — | odczyt | odczyt, zamknięcie |
| dziennik, role, zaproszenia | własna rola | własna rola | odczyt; nadaje role |

Funkcje dla API: `public`, kontrola roli, lista meta-testu; reszta w `private` (D-017).

## 7. Zakres MVP

**Budujemy** wszystkie 13 wymagań i integrację Tessie (atrapa; cron raz dziennie + „Synchronizuj teraz”, D-004),
reguły R-01–R-08 z ekranem danych źródłowych, dziennik z łańcuchem hashy, meta-testy i golden.

**Celowo nie budujemy:** lokalizacji i map (RODO); komend do Tesli (Z-10); rankingów i statystyk „na osobę”
(profilowanie); automatycznych sankcji (alert to hipoteza); zatwierdzania rezerwacji (psuje 30 s); powiadomień;
API operatora kart (CSV wystarcza); synchronizacji częstszej niż dzienna (Vercel Hobby); logowania hasłem
w produkcji; podsumowania przez AI (auto + godziny to dane osobowe, D-018); rozliczania przejazdów prywatnych.

## Tesla: dane i dostęp

**Przechowujemy:** czas startu i końca, km, licznik przed i po, czas i kWh ładowania, koszt, **typ** ładowarki.
**Odrzucamy przy mapowaniu:** współrzędne, adresy i nazwy miejsc, trasę, prędkości, historię baterii, dane kabiny
i Sentry. Każdy alert (R-05–R-07) wynika z czasu, km i typu ładowarki; lokalizacja ujawnia życie prywatne
(minimalizacja, ograniczenie celu). W dochodzeniu dane zostają w Tessie (§3, pkt 6).
**Dostęp:** klucz w telefonie tylko dla imiennie wskazanych osób, przegląd co miesiąc; alerty R-05–R-07 (§4);
regulamin użycia prywatnego to decyzja firmy, a jego brak to też możliwe niewinne wyjaśnienie.
