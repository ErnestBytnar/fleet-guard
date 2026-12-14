# Fleet Guard

Rezerwacja 4 aut służbowych (3 spalinowe + Tesla Model 3) i wykrywanie nadużyć. Zadanie rekrutacyjne.

- Produkcja: https://fleet-guard-iota-ecru.vercel.app (logowanie Google; dostęp przez domenę firmy albo zaproszenie)
- Analiza i wymagania: [`docs/analiza.md`](docs/analiza.md) · decyzje: [`docs/DZIENNIK_DECYZJI.md`](docs/DZIENNIK_DECYZJI.md)
  · bezpieczeństwo: [`SECURITY.md`](SECURITY.md)

> Szkic z Fazy 2. Pełny README (uruchomienie na macOS, najważniejsze decyzje, praca z AI) powstaje w F8.

## Uruchomienie lokalne (WSL2 / Linux)

Wymagania: Node 24 (`nvm use`), pnpm przez corepack, Docker.

```
pnpm install
cp .env.example .env.local        # uzupełnij wartości z `pnpm supabase status`
pnpm supabase start
pnpm dev                          # http://127.0.0.1:3000 (nie localhost: inny host dla cookies)
```

Sprawdzenia: `pnpm lint`, `pnpm typecheck`, `pnpm test` (jednostkowe), `pnpm test:golden` (dane z zadania →
alerty z analizy), `pnpm test:db` (pgTAP, w tym meta-testy konfiguracji), `pnpm test:api` (rejestracja, ataki na
uprawnienia i silnik reguł na bazie z seedem, wymaga `pnpm supabase start` i bazy po `pnpm supabase db reset`),
`pnpm test:e2e` (ekrany z sesją lokalnego użytkownika, wymaga też `pnpm dev`; reguły po imporcie potrzebują
`SUPABASE_SECRET_KEY` lokalnego stosu z `pnpm supabase status`). CI (GitHub Actions) uruchamia wszystko poza e2e
przy każdym pushu; job `db` stawia lokalny Supabase w Dockerze.

Pierwszy administrator (lokalnie i na nowej bazie): zaproszenie startowe dopisane przez właściciela bazy (SQL Editor
albo `pnpm supabase db query`), potem logowanie tym adresem. Kolejne osoby zaprasza już admin w aplikacji
(`admin_invite`), a role zmienia `admin_set_role`.

```
insert into public.invitations (email, role, bootstrap, expires_at)
values ('ja@example.com', 'admin', true, now() + interval '7 days');
```

## Ekrany (F4)

Mobile-first, ciemny motyw. Dane pobiera wyłącznie serwer (Server Components) sesją użytkownika, zapisy idą przez
Server Actions z walidacją zod, a granicą jest baza (RLS, triggery, funkcje `check_out`, `check_in`,
`cancel_reservation`). Czas tylko przez `lib/time` (Europe/Warsaw).

- `/rezerwuj` (start dla pracownika i admina): auto → „Teraz” albo data i godzina → 1/2/4/8 h albo „Do…” → cel →
  „Zarezerwuj”. Domyślnie „Teraz” i 2 h, więc najkrótsza ścieżka to 3 dotknięcia (auto, podpowiedź celu, zapis).
  Kolizja: komunikat z zajętymi okresami auta (bez osób).
- `/moje`: własne rezerwacje; szczegóły z odbiorem i zwrotem (licznik obowiązkowy dla aut spalinowych, w Tesli
  opcjonalny do porównania), wcześniejszy zwrot skraca rezerwację, anulowanie przed odbiorem.
- `/zajetosc`: oś doby dla każdego auta na dziś i 13 kolejnych dni (dni 23 h i 25 h przy zmianie czasu rysowane
  w rzeczywistym czasie), własne rezerwacje oznaczone „Twoja”. Księgowość widzi tylko ten ekran, bez przycisków zapisu.

Lokalnie seed dodaje 4 auta (Octavia i Tesla z zadania, dwa spalinowe przykładowe). Na produkcji auta z zadania
dodaje `supabase/prod-vehicles.sql`, uruchamiany raz ręcznie w panelu Supabase (SQL Editor) po wdrożeniu migracji;
dwa pozostałe auta spalinowe mają te same wymyślone dane co seed [Z], do poprawienia po poznaniu danych firmy.

Auto, którego kierowca nie zwrócił (np. konto wyłączone), zwraca admin funkcją `admin_check_in` z powodem
i licznikiem (D-032); ekran administracji w F8.

## Ekrany (F5, F6)

- `/import` (admin, link z „Raporty”): plik CSV od operatora kart (UTF-8, średnik, do 1 MB). Wiersze błędne formalnie
  wracają z numerem linii i nie są zapisywane; wiersze podejrzane (52 l, karta spoza systemu, tankowanie poza
  rezerwacją) są zapisywane i ocenia je silnik reguł. Ten sam plik drugi raz albo ta sama transakcja w innym pliku nie
  tworzy duplikatu (klucz: auto, karta, chwila, litry, kwota); raport ostrzega, że plik był już wgrany. Transakcja
  trafia do rezerwacji, która ją pokrywa (D-032).
- `/raporty` (admin, księgowość): miesiąc (Europe/Warsaw), podsumowanie, transakcje z osobą z rezerwacji albo
  „bez rezerwacji”, eksport CSV transakcji, rezerwacji i alertów. Pliki przez `lib/csv/export`: BOM, średnik,
  przecinek dziesiętny, tekst zaczynający się od `= + - @`, tabulatora albo CR/LF dostaje apostrof (bez wykonania
  formuły w Excelu).
- `/alerty` (admin, księgowość; start dla księgowości): otwarte, zamknięte, wszystkie. Admin uruchamia reguły
  przyciskiem; reguły ruszają też po imporcie i po zwrocie auta. Szczegóły alertu: wyjaśnienie z liczbami, dane
  źródłowe (wydanie i zwrot, transakcje, odczyty, przejazdy, ładowania), osoby powiązane z zastrzeżeniem „powiązanie nie oznacza
  sprawstwa”, zamknięcie z komentarzem 10–2000 znaków (osoba powiązana nie zamyka), historia z dziennika zmian.
- `/zwroty` (admin, link z „Alerty”): auta wydane, oznaczenie „Po czasie” i zwrot za osobę, która nie wpisała go
  sama (licznik, powód 10–500 znaków). Taki zwrot uruchamia reguły i zawsze daje alert R-09, w którym admin jest
  osobą powiązaną (zamknąć go musi inny admin).

## Reguły wykrywania i test golden (F6)

Reguły R-01–R-08 (analiza §4) to czyste funkcje w `lib/rules` (jedna reguła, jeden plik) z rejestrem
`lib/rules/registry.ts`. Serwer wczytuje fakty kluczem secret (reguły widzą dane wszystkich, a pracownik tylko
swoje), a alerty zapisuje `public.record_alerts()`, wykonywalna wyłącznie przez klucz secret, z deduplikacją po
`dedupe_key`: ponowne uruchomienie nie tworzy duplikatów i nie otwiera zamkniętych alertów.

`pnpm test:golden` liczy reguły na danych z tabel zadania (`tests/golden/task-data.ts`) i oczekuje dokładnie 9
alertów z analizy: R-01 (Octavia 03–13.11 ≥ 61,9 l, ok. 377 zł; okno 12–13.11 ≥ 19,8 l), R-02 ×2 (07.11 10:15,
13.11 21:10), R-03 (13,6 l/100 km), R-04 (330 km), R-05 (19.11: 12 760 vs 13 088), R-06 ×2 (17.11 20:30, 18.11 07:20),
R-07 (Supercharger 17.11 22:20); bez alertu dla 10.11 07:50, ładowania firmowego 16.11 i różnicy 1 km 17.11. Seed
lokalnej bazy ma te same dane i identyfikatory: `pnpm test:api` sprawdza, że fakty wczytane z bazy dają identyczne
szkice alertów. Bilans baku liczy aplikacja zachłannie (bez solvera); `python3 scripts/analysis/check_tank_greedy.py`
porównuje go z programem liniowym z `fuel_bounds.py` (te same wyniki dla danych zadania, nigdy surowszy na 5000
losowych przypadkach).

## Tesla i Tessie (F7)

Synchronizacja z Tessie raz dziennie (cron Vercel, `vercel.json`, 05:00 UTC) i przyciskiem „Synchronizuj teraz”
na ekranie **Tessie** (`/tessie`, tylko admin, link z Alertów; tam też historia synchronizacji). Po każdej udanej
synchronizacji uruchamiają się reguły (R-05, R-06, R-07 dla Tesli).

- **Klient HTTP** (`lib/tessie/client.ts`): token w nagłówku `Authorization`, `distance_format=km`, ponawianie przy
  429 (zgodnie z `Retry-After`) i 5xx z odstępem wykładniczym; 401/403/404 bez ponawiania. Błąd to krótki kod
  (np. `rate_limited`) w historii, bez treści odpowiedzi i tokenu.
- **Allowlista pól** (`lib/tessie/schemas.ts`, `map.ts`): zapisujemy czas, km, licznik, kWh, koszt i typ ładowarki.
  Współrzędne, adresy, prędkości i stan baterii odrzuca parser; współrzędne ładowania służą tylko do rozpoznania
  ładowarki firmowej (`TESSIE_COMPANY_LOCATION`). Tabele nie mają kolumn na miejsce (test pgTAP).
- **Licznik** (D-012): przejazdy nie mają licznika bezwzględnego; odczyt z `/state` w jednostce z
  `TESSIE_ODOMETER_UNIT` (`mi` × 1,609344 albo `km`; w trybie `real` obowiązkowa, atrapa: mile) trafia do odczytów
  `tesla_api` i kotwiczy liczniki przejazdów wstecz (koniec = licznik auta, początek = koniec − km).
- **Zapis**: `public.record_tessie_sync()` wyłącznie kluczem secret; upsert po `external_id` (ponowna synchronizacja
  nie tworzy duplikatów), przypisanie przejazdu do rezerwacji, historia w `sync_runs` (czyta tylko admin).
  Okno: ostatnie 120 dni (horyzont reguł), każde uruchomienie pokrywa poprzednie.
- **Tryby** (`TESSIE_MODE`): `mock` to atrapa HTTP `/api/mock/tessie/...` z danymi zadania i identyfikatorami seeda
  (lokalnie synchronizacja rozpoznaje 8 przejazdów i 2 ładowania jako znane, licznik 13 118 km); w produkcji Vercel
  atrapa jest wyłączona (Z-11). `real` to `api.tessie.com` z `TESSIE_API_TOKEN`, `TESSIE_VIN` i
  `TESSIE_ODOMETER_UNIT`. Puste: wyłączone.
- **Cron**: `GET /api/cron/tessie-sync` z `Authorization: Bearer ${CRON_SECRET}`; bez zmiennej (lub krótszej niż
  16 znaków) każde żądanie dostaje 401. Zawsze robi lekkie zapytanie do bazy (podtrzymanie darmowego projektu
  Supabase), także gdy synchronizacja jest wyłączona; wtedy odpowiada `tessie: "disabled"`.
- **Produkcja i demo** (D-035): firma nie ma Tesli w Tessie, więc na produkcji `TESSIE_MODE` jest puste (synchronizacja
  wyłączona, cron tylko podtrzymuje bazę), a atrapa jest tam zablokowana. Synchronizację pokazujemy lokalnie:
  `pnpm supabase db reset`, `pnpm dev` z `TESSIE_MODE=mock` i `SUPABASE_SECRET_KEY` (lokalny klucz z
  `pnpm supabase status`), potem Alerty → „Tesla: synchronizacja z Tessie” → „Synchronizuj teraz”. Dane seeda są już
  zapisane, więc wynik to 8 znanych przejazdów, 2 znane ładowania i licznik 13 118 km. Żeby zobaczyć nowe rekordy
  i alerty Tesli powstające z synchronizacji: zaraz po `db reset`, przed pierwszym uruchomieniem reguł, usuń przejazdy
  i ładowania z lokalnej bazy (`delete from public.tesla_drives; delete from public.tesla_charges;` w Studio).
  Synchronizacja zapisze wtedy 8 nowych przejazdów i 2 ładowania, a reguły utworzą 9 alertów z testu golden, w tym
  alerty Tesli R-05, R-06 ×2 i R-07.


Testy: `pnpm test` (`tests/unit/tessie`: ponawianie, 429, brak współrzędnych, mile → km, kotwica),
`pnpm test:db` (`tessie_sync.test.sql`), `pnpm test:api` (`tessie-sync.test.ts`: atrapa na bazie z seedem daje
te same liczniki i alerty co golden), `pnpm test:e2e` (przycisk, historia, cron; wymaga `TESSIE_MODE=mock`,
opcjonalnie `E2E_CRON_SECRET`).

## Wdrożenie (D-029)

Supabase (projekt `grnwlieuukxdcplsovai`, `eu-west-1`) + Vercel (funkcje w `dub1`, `vercel.json`).
Wypchnięcie na `main` wdraża aplikację; migracje bazy wysyłamy osobno i **wcześniej**: najpierw `db push` na
produkcję, potem `git push` (procedura i cofnięcie: [`docs/RUNBOOK.md`](docs/RUNBOOK.md)).

1. Migracje: przed F3 sprawdzenie danych `pnpm supabase db query --remote --read-only -f scripts/prod-db-preflight-f3.sql`
   (wszystkie `ok` = true), potem `pnpm supabase db push --remote --dry-run` i bez `--dry-run`. Nigdy `--include-seed`:
   seed włącza rejestrację e-mailem. Reguła `deny` w `.claude/settings.json` łapie tylko podstawowe formy polecenia,
   więc to ograniczenie wygody dla Claude Code, nie zabezpieczenie.
2. Auth w panelu Supabase według tabeli „Konfiguracja produkcji poza repozytorium” w [`SECURITY.md`](SECURITY.md).
   Nie przez `supabase config push`: `config.jsonc` zawiera ustawienia lokalne.
3. Vercel, zmienne środowiskowe: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `NEXT_PUBLIC_SITE_URL` (tylko Production, dokładnie adres aplikacji), `ENABLE_EXPERIMENTAL_COREPACK=1`;
   Node 24.x. `NEXT_PUBLIC_*` trafiają do kodu przy budowaniu, więc ich zmiana wymaga nowego builda.
   Od F6 także `SUPABASE_SECRET_KEY` (klucz secret projektu, tylko Production, oznaczony jako Sensitive): bez niego
   aplikacja działa, ale reguły się nie uruchamiają (import i przycisk „Uruchom reguły” pokazują komunikat).
   Od F7: `CRON_SECRET`, `TESSIE_MODE`, `TESSIE_API_TOKEN` (Sensitive), `TESSIE_VIN`, `TESSIE_COMPANY_LOCATION`
   (procedura: [`docs/RUNBOOK.md`](docs/RUNBOOK.md), „Wdrożenie F7”).
4. Sprawdzenie:
   ```
   pnpm check:prod-auth --url https://grnwlieuukxdcplsovai.supabase.co --key <sb_publishable_...> \
     --site <adres aplikacji> --google-client-id <id klienta fleet-guard-prod>
   pnpm supabase db query --remote --read-only -f scripts/prod-db-checks.sql
   ```
   oraz logowanie kontem zaproszonym (dostęp) i kontem bez zaproszenia (odmowa).

## Znane ograniczenia

- Logowanie działa tylko pod adresem produkcyjnym. Podglądy Vercela odpowiadają 500, bo nie mają `NEXT_PUBLIC_SITE_URL`
  (bezpieczna porażka, D-027).
- Aplikacja Google jest w trybie Testing: zalogują się tylko konta z listy testerów.
- Darmowy Supabase usypia projekt po 7 dniach bez aktywności; Vercel Hobby uruchamia cron najwyżej raz dziennie.
- Reguły oceniają bieżący miesiąc i trzy poprzednie (Europe/Warsaw). Odczyt licznika sprzed tego zakresu nie
  ogranicza bilansu, więc wynik na brzegu zakresu jest najwyżej łagodniejszy.
- Seed lokalny ma osoby z arkusza zadania jako fikcyjne konta bez hasła (`*@przyklad.invalid`); produkcja ich nie ma.
- Tessie: jednostka licznika z `/state` nie jest opisana w dokumentacji; ustawia ją `TESSIE_ODOMETER_UNIT`
  (do potwierdzenia na prawdziwym aucie, D-012). Waluta kosztu ładowania to ustawienie konta Tessie; przyjęte PLN. Przejazd pominięty przez Tessie
  przesuwa zakotwiczony licznik wcześniejszych przejazdów.
- Tessie: na produkcji `TESSIE_MODE` jest puste, a atrapa zablokowana (Z-11), więc synchronizacja działa tam dopiero
  z prawdziwym tokenem, VIN-em i jednostką licznika; demo synchronizacji odbywa się lokalnie (wyżej).

## Zmiany względem analizy

- **Nowa reguła R-09 „zwrot po czasie”** (D-034; analiza §4 ma R-01–R-08): alert przy zwrocie ponad 30 min po końcu
  rezerwacji, przy aucie bez zwrotu ponad 30 min po końcu i przy zwrocie wpisanym przez inną osobę (admin). Do tego
  przedział wydanie–zwrot pokrywa zdarzenia najwyżej do początku następnej rezerwacji auta, a okres rezerwacji nie
  pokrywa zdarzeń, gdy auto jest wydane komuś innemu. Dane zadania nie wywołują R-09 (golden: nadal 9 alertów).
- **Domeny firmowe (`allowed_domains`) zmienia tylko właściciel bazy** (SQL Editor), a nie administrator w aplikacji
  (plan zakładał, że admin zarządza obiema listami dostępu, D-026). Domena to konfiguracja wdrożenia, zmienia się
  rzadko, a każda funkcja wołana przez API to dodatkowa powierzchnia ataku. Admin widzi listę domen; zmiany trafiają
  do dziennika. Zaproszenia admin zarządza w aplikacji (`admin_invite`, `admin_revoke_invitation`). (D-030)
- **Rezerwacja pokrywa zdarzenie według `period_set_at`, nie `created_at`** (analiza §4: „rezerwacja utworzona po
  zdarzeniu go nie pokrywa”). Okres rezerwacji można zmienić, więc reguły porównują zdarzenie z chwilą ostatniego
  ustawienia okresu; wynik przeglądu bezpieczeństwa F3 (W1, D-030). Od F4 skrócenie okresu (wcześniejszy zwrot) nie zmienia
  `period_set_at`: skrócona rezerwacja niczego nowego nie pokrywa, a inaczej tankowanie w trakcie jazdy wypadłoby
  z pokrycia po wcześniejszym zwrocie (D-031).
- **Wcześniejszy zwrot skraca okres w funkcji `check_in()`, a nie w osobnym triggerze** (analiza §6). Status
  `returned` ustawia i tak tylko ta funkcja, więc jedno miejsce wystarcza. Zwrot przed początkiem okresu (odbiór do
  15 min wcześniej) skraca rezerwację do minuty; spóźniony zwrot nie wydłuża okresu (mógłby nachodzić na następną
  rezerwację), rzeczywisty czas zwrotu jest w `vehicle_usages` (D-031).
- **Tolerancja ±30 min dotyczy okresu rezerwacji, a nie chwili jej utworzenia** (analiza §4: „rezerwacja utworzona
  po zdarzeniu go nie pokrywa”). Rezerwacja pokrywa zdarzenie tylko, gdy `period_set_at` jest wcześniejsze niż
  zdarzenie; 10.11 07:50 zostaje bez alertu przy założeniu, że rezerwacje z arkusza powstały przed swoim
  początkiem [Z] (D-032).
- **Godzina powtórzona przy zmianie czasu (np. 25.10.2026 02:30) jest odrzucana**, tak jak nieistniejąca. Plan
  zostawiał wybór (wcześniejszy offset albo odrzucenie); odrzucenie nie zgaduje, którą z dwóch chwil wybrał
  pracownik (D-031).
- **R-01 i R-03 liczone w miesiącach kalendarzowych (Europe/Warsaw)** (analiza §4: „jeden alert na auto i okres”,
  bez definicji okresu). Miesiąc to okres rozliczenia księgowości; bak przechodzi przez granicę miesiąca, więc wynik
  jest najwyżej łagodniejszy. Nowa transakcja w miesiącu, dla którego alert już jest, tworzy nowy alert z pełniejszym
  bilansem; poprzedni zostaje do zamknięcia z komentarzem (D-033, propozycja).
