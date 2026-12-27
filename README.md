# Fleet Guard

Rezerwacja 4 aut służbowych (3 spalinowe + Tesla Model 3) i wykrywanie nadużyć. Zadanie rekrutacyjne.

- **Produkcja:** https://fleet-guard-iota-ecru.vercel.app (logowanie Google; dostęp przez domenę firmy albo zaproszenie)
- **Analiza (część 1):** [`docs/analiza.md`](docs/analiza.md) · [`docs/analiza.pdf`](docs/analiza.pdf) (5 stron, `pnpm analysis:pdf`)
- **Bezpieczeństwo:** [`SECURITY.md`](SECURITY.md) · **decyzje:** [`docs/DZIENNIK_DECYZJI.md`](docs/DZIENNIK_DECYZJI.md)
  · **procedury:** [`docs/RUNBOOK.md`](docs/RUNBOOK.md)

Stos: Next.js 16 (App Router, TypeScript, Server Components i Server Actions), Supabase (Auth z Google, Postgres
z RLS), Vercel (Hobby, cron raz dziennie), Tailwind CSS 4, Vitest, pgTAP, GitHub Actions.

**Zasada nadrzędna:** granicą bezpieczeństwa jest Postgres (RLS, constrainty, triggery, uprawnienia, funkcje
`SECURITY DEFINER` z kontrolą roli). Server Actions to wygoda i walidacja wejścia, nie zabezpieczenie. Każdy atak
z wymagania 10 (cudze dane, własna rola, edycja dziennika) jest testowany bezpośrednio przez API Supabase.

## Spis treści

1. [Role i ekrany](#role-i-ekrany)
2. [Uruchomienie lokalne](#uruchomienie-lokalne)
3. [Zmienne środowiskowe](#zmienne-środowiskowe)
4. [Testy i CI](#testy-i-ci)
5. [Reguły wykrywania i test golden](#reguły-wykrywania-i-test-golden)
6. [Tesla i Tessie](#tesla-i-tessie)
7. [Najważniejsze decyzje techniczne](#najważniejsze-decyzje-techniczne)
8. [Wdrożenie](#wdrożenie)
9. [Dostęp: zaproszenia z rolą (konta rekruterów)](#dostęp-zaproszenia-z-rolą-konta-rekruterów)
10. [Znane ograniczenia](#znane-ograniczenia)
11. [Źródła zdjęć](#źródła-zdjęć)
12. [Praca z AI](#praca-z-ai)
13. [Zmiany względem analizy](#zmiany-względem-analizy)

## Role i ekrany

Mobile-first, ciemny motyw; na telefonie nawigacja w pasku u dołu (w zasięgu kciuka). Dane pobiera wyłącznie serwer
sesją użytkownika (RLS), zapisy idą przez Server Actions z walidacją zod do funkcji bazy. Czas tylko przez
`lib/time` (Europe/Warsaw na wejściu i wyjściu, `timestamptz` w bazie).

| Ekran | Kto | Co |
|---|---|---|
| `/rezerwuj` | pracownik, admin | auto → „Teraz” albo data i godzina → 1/2/4/8 h albo „Do…” → cel (kilka z listy i „Inne”, D-042; najczęstsze na wierzchu, D-047) → „Zarezerwuj”. „Jak ostatnio” wybiera auto i cele z poprzedniej rezerwacji (D-050). Pod celem mapa „Gdzie odebrać auto” (stałe miejsce postoju wybranego auta, OpenStreetMap). Domyślnie „Teraz” i 2 h: najkrótsza ścieżka to 3 dotknięcia. Kolizja: zajęte okresy auta bez osób. Godzina nieistniejąca i powtórzona przy zmianie czasu odrzucona.; zwinięte „Porównaj koszt”: szacowane km → koszt wolnych aut, „najtańsze” (D-058) |
| `/moje` | pracownik, admin | własne rezerwacje; odbiór i zwrot z licznikiem (auto spalinowe: obowiązkowy; Tesla: opcjonalny przy włączonym Tessie, obowiązkowy bez niego, D-046); przy odbiorze także kod QR do wydania przez admina, ważny 15 min (D-043, D-046); wcześniejszy zwrot skraca rezerwację, anulowanie przed odbiorem; powód zmiany, jeśli rezerwację zmienił admin (D-048) |
| `/zajetosc` | wszyscy | oś doby każdego auta na dziś i 13 dni (doby 23 h i 25 h przy zmianie czasu), bez osób i celów; własne oznaczone „Twoja” |
| `/wyjasnienia` | pracownik, admin | alerty, w których jest się osobą powiązaną: reguła, auto, okres, podstawa powiązania, liczba innych osób (bez nazwisk i bez danych źródłowych); jedno wyjaśnienie do 1000 znaków, poprawiane do zamknięcia alertu (D-054) |
| `/alerty` | admin, księgowość | otwarte / zamknięte / wszystkie; szczegóły: wyjaśnienie z liczbami, wersja reguły i progi, z którymi alert powstał (D-051), dane źródłowe, osoby powiązane („powiązanie nie oznacza sprawstwa”), wyjaśnienia osób powiązanych (tylko admin) i zamknięcie z komentarzem 10–2000 znaków (tylko admin, nie we własnej sprawie; nieprzeczytane wyjaśnienie wymaga potwierdzenia, D-054), sekcja „Sprawa” (tylko admin: link, dodanie do otwartej sprawy albo nowa sprawa, D-055), historia z dziennika |
| `/raporty` | admin, księgowość | jeden okres od–do (miesiąc jako skrót; 1.–10. dnia domyślnie poprzedni miesiąc) i zakładki: „Zamknięcie okresu” (tankowania bez rezerwacji, otwarte alerty, koszt, karta − szacunek, „Pobierz wszystko” jako ZIP z CSV), „Transakcje” (z osobą z rezerwacji albo „bez rezerwacji”), „Koszty” w czterech widokach (osoba i auto, wg osoby, wg auta, szczegóły użyć) po cenie z dnia wydania; tabela (na telefonie karty) i CSV z wierszem SUMA (D-044, D-045, D-049, D-050); zakładka „Wykorzystanie”: dni robocze z rezerwacją (pon.–pt. bez świąt ustawowych), km, koszt, koszt/km, wskazówka poniżej 20%, CSV i w paczce (D-057) |
| `/import` | admin | CSV operatora kart (UTF-8, średnik, do 1 MB): wiersze błędne formalnie odrzucone z numerem linii, podejrzane zapisane i ocenione regułami; drugie wgranie nie tworzy duplikatów |
| `/auta` | admin | lista aut ze zdjęciem i znacznikiem „niekompletne”; dodawanie i edycja (numer, marka i model, nadwozie, rodzaj, bak, spalanie, cena, zdjęcie w prywatnym buckecie bez EXIF); karty paliwowe, miejsce postoju (współrzędne albo link z mapy), historia cen od dnia, aktywne rezerwacje auta, naklejka QR do druku; wyłączanie zamiast usuwania, odrzucone przy przyszłej rezerwacji (D-044, D-049, D-050) |
| `/auta/<id>/os-czasu` | admin, księgowość | oś czasu auta: rezerwacje, wydania i zwroty z licznikiem, tankowania kartą, przejazdy i ładowania Tesli, alerty, wpisy dziennika (tylko admin, bez treści); okres do 92 dni, filtr rodzajów, zdarzenia poza rezerwacją i luki licznika oznaczone; link z alertu (D-053) |
| `/rezerwacje` | admin | rezerwacje wszystkich osób (filtr auta i osoby); przyszłą przenosi na inne auto lub termin albo anuluje, rozpoczętą anuluje albo kończy teraz, zawsze z powodem widocznym dla osoby (D-048) |
| `/cele` | admin | wspólna lista celów: poprawa nazwy, ukrycie i przywrócenie, liczba użyć (D-047) |
| `/administracja` | admin | wejście do narzędzi admina (link w nagłówku) |
| `/moje-dane` | każda rola | kopia własnych danych (RODO art. 15 i 20): liczby, pobranie JSON albo ZIP z CSV, 3 razy na godzinę, inne osoby jako „inna osoba”; link: imię w nagłówku i /prywatnosc (D-056) |
| `/administracja/retencja` | admin | retencja danych: stan (domyślnie wyłączona), podgląd próbny według tabel i miesięcy, przebiegi z crona, zmiana z komentarzem i potwierdzeniem nieodwracalności (D-060) |
| `/administracja/zdrowie` | admin | zdrowie danych: ostatni import CSV, brak transakcji za zakończony miesiąc, Tessie, cron, ostatnie uruchomienie reguł (rejestr `rule_runs`); stan kolorem i tekstem (D-059) |
| `/sprawy` | admin | teczki spraw: lista, nowa sprawa (także z ekranu alertu, D-055) |
| `/sprawy/<id>` | admin | alerty sprawy (alert w najwyżej jednej otwartej), notatki bez edycji, zamknięcie i ponowne otwarcie, „Pobierz PDF” (skrót SHA-256 zapisany w dzienniku przed wydaniem pliku), lista eksportów ze skrótami (D-055) |
| `/sprawy/weryfikacja` | admin | sprawdzenie pliku PDF: „zgodny z eksportem nr X z dnia Y” albo „brak zgodności”; plik do 3,5 MB, nie jest zapisywany (D-055) |
| `/administracja/reguly` | admin | aktywne progi reguł; podgląd „co jeśli” na historii (do 12 miesięcy: ile alertów teraz, ile przy nowych progach, lista różnic), zapis jako nowa wersja z komentarzem i historia wersji (D-051, D-052) |
| `/auto/<id>` | pracownik, admin | link z naklejki QR w aucie: odbiór lub zwrot własnej rezerwacji tego auta, a bez niej formularz z tym autem (D-050) |
| `/wydanie/<token>` | admin | ekran po zeskanowaniu kodu QR z „Moje” (D-043): osoba, auto, okres, stan licznika i „Wydaj auto” (ta sama logika co samodzielny odbiór); kod jednorazowy i ważny 15 min, tylko dla osoby, która może jeździć (D-046); po zalogowaniu powrót na ten ekran |
| `/zwroty` | admin | auta wydane, „Po czasie”, zwrot za osobę, która go nie wpisała (licznik i powód; zawsze alert R-09 do sprawdzenia przez innego admina) |
| `/tessie` | admin | „Synchronizuj teraz” i historia synchronizacji |
| `/uzytkownicy` | admin | zaproszenia z rolą (dodanie, unieważnienie, historia), zmiana roli i wyłączenie konta innej osoby (poza kontem startowym), lista domen (tylko odczyt) |
| `/prywatnosc` | wszyscy, także bez logowania | informacja dla pracowników (RODO): co zbieramy, po co, kto widzi, jak długo, prawa; link z logowania i stopki |

Księgowość ma tylko odczyt (alerty, raporty z eksportem, zajętość), bez przycisków zapisu; baza i tak odrzuca jej zapisy.
Pracownik widzi tylko alerty, w których jest osobą powiązaną, bez danych źródłowych i nazwisk innych osób, i może
dodać wyjaśnienie (D-054, SECURITY.md Z-08).

Seed lokalny: 4 auta (Octavia i Tesla z zadania, dwa spalinowe przykładowe [Z]), rezerwacje, odczyty, transakcje,
przejazdy i ładowania z tabel zadania; osoby z arkusza jako fikcyjne konta bez hasła (`*@przyklad.invalid`).
Produkcja nie ma seeda; auta dodaje `supabase/prod-vehicles.sql` (raz, ręcznie w SQL Editor).

## Uruchomienie lokalne

Działa tak samo na Linuksie, WSL2 (repo w systemie plików WSL) i macOS. Wymagania: Node 24 (`.nvmrc`, `nvm use`),
pnpm przez corepack (`corepack enable`; wersja z `packageManager`), Docker (Docker Desktop albo OrbStack na macOS).

```
pnpm install
pnpm supabase start                  # lokalny stos w Dockerze: migracje + seed
pnpm supabase status                 # adres API i klucze lokalne
cp .env.example .env.local           # uzupełnij: URL, klucz publishable, klucz secret z `status`
pnpm dev                             # http://127.0.0.1:3000 (nie localhost: inny host dla cookies, PKCE się nie uda)
```

- **Baza od zera:** `pnpm supabase db reset` (wszystkie migracje + `supabase/seed.sql`).
- **Logowanie lokalne przez Google:** klient OAuth „fleet-guard-local” z przekierowaniem
  `http://127.0.0.1:54321/auth/v1/callback`; jego `client_id` i sekret w `supabase/.env` (poza gitem) jako
  `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` i `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`. Zmiana tego pliku albo
  `supabase/config.jsonc` działa po `pnpm supabase stop` + `pnpm supabase start`.
- **Pierwszy administrator** (lokalnie i na nowej bazie): zaproszenie startowe dopisane przez właściciela bazy
  (Studio / SQL Editor), potem logowanie tym adresem przez Google. Kolejne osoby zaprasza już admin w aplikacji
  (`/uzytkownicy`).
  ```
  insert into public.invitations (email, role, bootstrap, expires_at)
  values ('ja@example.com', 'admin', true, now() + interval '7 days');
  ```
- **Bez konta Google:** testy API i e2e zakładają konta e-mail w domenie testowej (lokalnie seed włącza rejestrację
  e-mailem, `private.auth_settings.allow_email_signup`; produkcja tylko Google).

## Zmienne środowiskowe

Wzorzec: [`.env.example`](.env.example). Lokalnie `.env.local` (poza gitem), na produkcji zmienne projektu Vercel.

| Zmienna | Gdzie | Wymagana | Opis |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | przeglądarka i serwer | tak | adres projektu Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | przeglądarka i serwer | tak | klucz publishable (dawny „anon”); RLS decyduje o danych |
| `NEXT_PUBLIC_SITE_URL` | serwer | tak (Production) | dokładny adres aplikacji, cel powrotu po logowaniu; brak = 500 (bezpieczna porażka, D-027) |
| `SUPABASE_SECRET_KEY` | tylko serwer (`server-only`), Sensitive | dla reguł i Tessie | klucz secret („service_role” z treści zadania, D-011); bez niego aplikacja działa, ale reguły i synchronizacja się nie uruchamiają |
| `CRON_SECRET` | tylko serwer, Sensitive | dla crona | min. 16 znaków; Vercel wysyła go w `Authorization: Bearer`; brak = każde żądanie 401 |
| `TESSIE_MODE` | tylko serwer | nie | `mock` (atrapa, nie działa na produkcji Vercel), `real`, puste = wyłączone |
| `TESSIE_API_TOKEN` | tylko serwer, Sensitive | przy `real` | token Tessie (otwiera auto: procedura wymiany w SECURITY.md) |
| `TESSIE_VIN` | tylko serwer | przy `real` | VIN, taki sam jak `vehicles.tessie_vin` |
| `TESSIE_ODOMETER_UNIT` | tylko serwer | przy `real` | `mi` albo `km` (jednostka licznika z `/state`, D-012) |
| `TESSIE_COMPANY_LOCATION` | tylko serwer | nie | `szer,dł[,promień m]` ładowarki firmowej; współrzędne ładowań służą tylko do tej klasyfikacji |
| `ENABLE_EXPERIMENTAL_COREPACK` | Vercel | tak | `1`, żeby Vercel użył wersji pnpm z `packageManager` |

`NEXT_PUBLIC_*` trafiają do kodu przy budowaniu: zmiana wymaga nowego builda. Żaden sekret nie ma prefiksu
`NEXT_PUBLIC_`; klient z kluczem secret istnieje tylko w `lib/supabase/admin.ts`.

## Testy i CI

| Komenda | Co sprawdza | Wymaga |
|---|---|---|
| `pnpm lint`, `pnpm typecheck` | ESLint, `tsc --noEmit` (też pre-commit przez lefthook) | – |
| `pnpm test` | jednostkowe (TZ=UTC): czas i DST, parser i eksport CSV, reguły R-01–R-10, klient i mapowanie Tessie, logowanie | – |
| `pnpm test:golden` | dane z tabel zadania → dokładnie 9 alertów z analizy, bez fałszywych alarmów | – |
| `pnpm test:db` | pgTAP: RLS, triggery licznika i rezerwacji, dziennik, hook rejestracji, import, meta-testy konfiguracji | `pnpm supabase start` |
| `pnpm test:api` | ataki przez REST z prawdziwym JWT (cudze dane, własna rola, dziennik), rejestracja (obca domena 403), silnik reguł i Tessie na bazie z seedem | `pnpm supabase start`, baza po `db reset` |
| `pnpm test:e2e` | ekrany z sesją lokalnych kont, formularze jak bez JS (rezerwacja, odbiór, zwrot, kolizja, DST, import, alerty, eksport, zwrot przez admina, Tessie, zaproszenia i role) | to co wyżej + `pnpm dev` z `TESSIE_MODE=mock`; opcjonalnie `E2E_CRON_SECRET` |

CI (GitHub Actions, `.github/workflows/ci.yml`) przy każdym pushu: job `check` (lint, typecheck, unit, golden)
i job `db` (lokalny Supabase w Dockerze od zera: migracje + seed, `test:db`, `test:api`). E2E uruchamiamy lokalnie.

## Reguły wykrywania i test golden

Reguły R-01–R-10 to czyste funkcje w `lib/rules` (jedna reguła, jeden plik) z rejestrem `lib/rules/registry.ts`.
Serwer wczytuje fakty kluczem secret (reguły widzą dane wszystkich, a pracownik tylko swoje), a alerty zapisuje
`public.record_alerts()`, wykonywalna wyłącznie przez klucz secret, z deduplikacją po `dedupe_key`: ponowne
uruchomienie nie tworzy duplikatów i nie otwiera zamkniętych alertów. Reguły ruszają po imporcie, po zwrocie auta,
po synchronizacji Tessie i przyciskiem „Uruchom reguły”.

| Reguła | Co | Dane zadania |
|---|---|---|
| R-01 | bilans baku: paliwo, które nie mogło trafić do baku (licznik jako zakres z rejestru) | Octavia 03–13.11 ≥ 61,9 l (ok. 377 zł); okno 12–13.11 ≥ 19,8 l |
| R-02 | tankowanie bez rezerwacji (±30 min) | 07.11 10:15, 13.11 21:10; **bez** alertu 10.11 07:50 |
| R-03 | spalanie w okresie ponad normę (słaby sygnał) | 13,6 l/100 km |
| R-04 | luka w liczniku między użyciami | 330 km (06.11 18:00 – 09.11 08:00) |
| R-05 | Tesla: wpis ręczny ≠ licznik z API | 19.11: 12 760 vs 13 088; **bez** alertu dla różnicy 1 km 17.11 |
| R-06 | Tesla: przejazd bez rezerwacji | 17.11 20:30, 18.11 07:20 |
| R-07 | Tesla: ładowanie poza ładowarką firmową bez rezerwacji | Supercharger 17.11 22:20; **bez** alertu 16.11 15:10 |
| R-08 | karta paliwowa użyta dla innego auta albo spoza systemu | – (wdrożona według analizy) |
| R-09 | zwrot po czasie albo wpisany przez inną osobę (D-034) | – |
| R-10 | tankowanie, przejazd albo ładowanie poza firmą w rezerwacji, której auta nikt nie wydał (D-037) | – (każda rezerwacja z arkuszy ma wydanie) |

`pnpm test:golden` liczy reguły na danych z `tests/golden/task-data.ts`; seed ma te same dane i identyfikatory,
a `pnpm test:api` sprawdza, że fakty wczytane z bazy dają identyczne alerty. Bilans baku aplikacja liczy
zachłannie (bez solvera); `python3 scripts/analysis/check_tank_greedy.py` porównuje go z programem liniowym
z `scripts/analysis/fuel_bounds.py` (te same wyniki dla danych zadania, nigdy surowszy na 5000 losowych przypadkach).

## Tesla i Tessie

Synchronizacja raz dziennie (cron Vercel, `vercel.json`, 05:00 UTC) i przyciskiem na `/tessie` (admin).

- **Klient HTTP** (`lib/tessie/client.ts`): token w nagłówku `Authorization`, `distance_format=km`, ponawianie przy
  429 (`Retry-After`) i 5xx z odstępem wykładniczym; 401/403/404 bez ponawiania; limit rozmiaru odpowiedzi. Błąd to
  krótki kod (np. `rate_limited`) w historii, bez treści odpowiedzi i tokenu.
- **Allowlista pól** (`lib/tessie/schemas.ts`, `map.ts`): czas, km, licznik, kWh, koszt, typ ładowarki. Współrzędne,
  adresy, prędkości i stan baterii odrzuca parser; tabele nie mają kolumn na miejsce (test pgTAP).
- **Licznik z API** (D-012): przejazdy nie mają licznika bezwzględnego; odczyt z `/state` (jednostka z
  `TESSIE_ODOMETER_UNIT`) zapisany jako odczyt `tesla_api` kotwiczy liczniki przejazdów wstecz. Wpis ręczny
  w Tesli to tylko deklaracja do porównania (R-05).
- **Zapis bez duplikatów:** `public.record_tessie_sync()` wyłącznie kluczem secret; upsert po `external_id`,
  przypisanie przejazdu do rezerwacji, historia w `sync_runs`. Okno 120 dni: pominięty cron nie gubi danych.
- **Atrapa** (`TESSIE_MODE=mock`): HTTP `/api/mock/tessie/...` z danymi zadania i identyfikatorami seeda, ten sam
  klient co dla prawdziwego API. Na produkcji Vercel zablokowana (Z-11).
- **Cron:** `GET /api/cron/tessie-sync` z `Bearer ${CRON_SECRET}`; zawsze lekkie zapytanie do bazy (podtrzymanie
  darmowego Supabase), także gdy synchronizacja jest wyłączona (`tessie: "disabled"`).
- **Produkcja i demo** (D-035): firma nie ma Tesli w Tessie, więc na produkcji `TESSIE_MODE` jest puste. Demo
  lokalnie: `pnpm supabase db reset`, `pnpm dev` z `TESSIE_MODE=mock` i lokalnym `SUPABASE_SECRET_KEY`, potem
  Alerty → „Tesla: synchronizacja z Tessie” → „Synchronizuj teraz” (8 znanych przejazdów, 2 ładowania, licznik
  13 118 km). Żeby zobaczyć nowe rekordy i alerty Tesli: zaraz po `db reset` usuń przejazdy i ładowania
  (`delete from public.tesla_drives; delete from public.tesla_charges;` w Studio); synchronizacja zapisze je
  ponownie, a reguły utworzą 9 alertów z testu golden.

## Najważniejsze decyzje techniczne

Pełne uzasadnienia i odrzucone opcje: [`docs/DZIENNIK_DECYZJI.md`](docs/DZIENNIK_DECYZJI.md).

- **Niezmienniki w bazie, detekcja w TS** (D-007). Kolizje (`tstzrange` + `EXCLUDE`), licznik (trigger z blokadą
  auta: nie niżej niż wcześniejsze, nie wyżej niż późniejsze, ≤ 1000 km na dobę), statusy wydania i zwrotu,
  dziennik i role pilnuje Postgres. Reguły wykrywania to czyste funkcje TS z testami i rejestrem.
- **Dostęp: hook `before_user_created` z domyślną odmową** (D-026, D-028): tylko Google z `email_verified`, domena
  z `allowed_domains` albo zaproszenie z rolą (D-010). Rola i członkostwo powstają raz, przy utworzeniu konta,
  związane z `user_id`, nie z e-mailem. `is_active` w każdej polityce: wyłączenie konta działa mimo ważnego JWT.
- **Role tylko w `user_roles`**, bez polityk zapisu dla ról API (także `service_role`); zmienia je wyłącznie
  `admin_set_role()` (aktywny admin, nie własna rola, zawsze zostaje aktywny admin). Nigdy z `user_metadata`.
- **Funkcje API w `public`, reszta w `private`** (D-017), domyślne uprawnienia Supabase cofnięte; meta-testy pgTAP
  pilnują RLS na każdej tabeli, listy funkcji wołalnych przez `/rpc`, `search_path = ''`, braku uprawnień `anon`.
- **Dziennik tylko do dopisywania z łańcuchem hashy** (D-030): wpisy dopisuje trigger, UPDATE/DELETE/TRUNCATE
  zablokowane także dla właściciela bazy (triggery), `verify_audit_chain()`.
- **Pokrycie zdarzenia rezerwacją** (D-032, D-034): okres ±30 min albo rzeczywisty przedział wydanie–zwrot (do
  następnej rezerwacji), zawsze z `period_set_at` wcześniejszym niż zdarzenie: rezerwacja dopisana po fakcie niczego
  nie „przykrywa”.
- **Import odrzuca błędne formalnie, nigdy podejrzane** (D-033): klucz naturalny transakcji (auto, karta, chwila,
  litry, kwota) blokuje duplikaty także między plikami; podejrzane wiersze trafiają do reguł.
- **Klucze publishable i secret** (D-011): secret tylko na serwerze, w jednym module, z minimalnymi uprawnieniami
  w bazie (SELECT na kolumny dla reguł, EXECUTE na `record_alerts()` i `record_tessie_sync()`).
- **Bez AI w alertach** (D-018): auto + godziny to dane osobowe (pseudonimowe); wyjaśnienie alertu jest tekstem
  z danymi źródłowymi.
- **Chodzący szkielet na produkcji od F2** (D-006) i kolejność wdrożenia: najpierw migracje, potem kod (RUNBOOK).

## Wdrożenie

Supabase (projekt `grnwlieuukxdcplsovai`, `eu-west-1`) + Vercel (funkcje w `dub1`). Wypchnięcie na `main` wdraża
aplikację; migracje wysyłamy osobno i **wcześniej**: najpierw `db push`, potem `git push` (procedura, cofnięcie
i wdrożenia poszczególnych faz: [`docs/RUNBOOK.md`](docs/RUNBOOK.md)).

1. Migracje: `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`, potem bez `--dry-run`. Cel zawsze
   jawnie przez `--remote=<ref>`: bez niego CLI celuje w bazę lokalną (szczegóły: RUNBOOK). Nigdy `--include-seed`
   (seed włącza rejestrację e-mailem).
2. Auth w panelu Supabase według tabeli „Konfiguracja produkcji poza repozytorium” w [`SECURITY.md`](SECURITY.md);
   nie przez `supabase config push` (`config.jsonc` ma ustawienia lokalne).
3. Zmienne Vercel według tabeli wyżej (Production; sekrety jako Sensitive), Node 24.x.
4. Sprawdzenie:
   ```
   pnpm check:prod-auth --url https://grnwlieuukxdcplsovai.supabase.co --key <sb_publishable_...> \
     --site <adres aplikacji> --google-client-id <id klienta fleet-guard-prod>
   pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql
   ```
   oraz logowanie kontem zaproszonym (dostęp) i kontem bez zaproszenia (odmowa).

### Dane demonstracyjne na produkcji

Żeby pokazać alerty bez prawdziwych danych firmy, produkcja może dostać dane z treści zadania: te same co lokalny
seed (arkusz rezerwacji z listopada 2026, wydania i zwroty z licznikiem, 5 transakcji kartą Octavii, 8 przejazdów
i 2 ładowania Tesli) z czterema fikcyjnymi pracownikami `@przyklad.invalid` (w aplikacji z dopiskiem „(demo)”).
Fikcyjne konta nie mogą się zalogować: domena `.invalid` nie istnieje, konto nie ma hasła ani tożsamości Google,
jest zablokowane w Auth i wyłączone w aplikacji.

**Wgranie** (po `supabase/prod-vehicles.sql`):

1. Supabase → projekt `grnwlieuukxdcplsovai` → SQL Editor → nowe zapytanie → treść
   [`supabase/prod-demo-data.sql`](supabase/prod-demo-data.sql) → Run.
2. Wynik: konta demo 4 (`bez_logowania = true`), rezerwacje 11, wydania i zwroty 11, odczyty licznika 22,
   transakcje kartą 5, przejazdy Tesli 8, ładowania Tesli 2. Błąd „… Nic nie zmieniono” oznacza kolizję z prawdziwymi
   danymi (np. prawdziwe odczyty licznika Octavii albo rezerwacje w tych godzinach); skrypt wtedy niczego nie zapisuje.
3. Aplikacja: admin → Alerty → „Uruchom reguły” → 9 nowych alertów jak w teście golden (R-01, R-02 ×2, R-03, R-04,
   R-05, R-06 ×2, R-07). Inna liczba oznacza prawdziwe dane na tych autach w listopadzie 2026.

Skrypt jest idempotentny (stałe identyfikatory i `on conflict do nothing` w jednej transakcji): ponowne
uruchomienie niczego nie zmienia. Nie zmienia prawdziwych kont, ról ani zaproszeń. Reguły liczą bieżący miesiąc
i trzy poprzednie, więc „Uruchom reguły” widzi listopad 2026 do końca lutego 2027; zapisane alerty zostają.

**Usunięcie:** SQL Editor → [`supabase/prod-demo-data-remove.sql`](supabase/prod-demo-data-remove.sql) → Run.
Wynik: same zera w wierszach danych. Skrypt usuwa wiersze demo, alerty, które na nie wskazują, i konta demo; prawdziwe
zdarzenia przypisane do rezerwacji demo zostają i dostają przypisanie od nowa. Wpisy w dzienniku zmian zostają
(dziennik jest tylko do dopisywania), więc wgranie i usunięcie demo są w nim widoczne.

**Aplikacja jak w codziennym użyciu (IX 2026 – I 2027, D-062).** Dwa dalsze skrypty, wgrywane po danych zadania:

- [`supabase/prod-demo-history.sql`](supabase/prod-demo-history.sql): wrzesień i październik 2026 na czterech autach;
- [`supabase/prod-demo-live.sql`](supabase/prod-demo-live.sql): Corolla i Fabia od 2 listopada, Octavia i Tesla od
  1 grudnia (ich listopad to dane zadania, bez zmian), rezerwacje do 21 stycznia, cele wyjazdów, ceny benzyny od dnia,
  ładowania Tesli. Poprawia też wartości wymyślone wcześniej: model, bak i normę Fabii, model Corolli oraz cele, stacje
  i kwoty w historii.

Wszystkie osoby są fikcyjne, z dopiskiem „(demo)” i zablokowane jak wyżej. Po „Uruchom reguły” do 9 alertów z zadania
dochodzą 4, każdy z niewinnym wyjaśnieniem: R-04 (Corolla, 14 km bez wpisu między 4 a 7 grudnia), R-08 (10 grudnia
Corolla zatankowana kartą Fabii), R-09 (26 listopada Fabia zwrócona 1 h 48 min po czasie) i R-10 (16 grudnia Tesla
pojechała bez kliknięcia „Odbierz”). Procedura, kontrola przed wgraniem i kolejność usuwania: `docs/RUNBOOK.md`.

## Dostęp: zaproszenia z rolą (konta rekruterów)

Firma nie ma jeszcze domeny Google Workspace w `allowed_domains`, więc dostęp daje zaproszenie (D-010):

1. Administrator loguje się i otwiera **Alerty → Użytkownicy i zaproszenia** (`/uzytkownicy`).
2. **Zaproś osobę:** adres konta Google, rola (Pracownik / Księgowość / Administrator), ważność 1–30 dni → „Zaproś”.
3. Osoba loguje się przez Google tym adresem (konto z potwierdzonym e-mailem) i od razu ma rolę. Zaproszenie
   przechodzi do historii jako „Wykorzystane”.
4. Zmiana roli albo wyłączenie konta: na tym samym ekranie, przy koncie (nie własnym i nie startowym). Wyłączenie
   odbiera dostęp od razu, także przy ważnej sesji. Wszystko trafia do dziennika zmian.

Konto startowe (to, które przyjęło zaproszenie startowe) jest chronione: żaden admin nie zmieni mu roli ani go nie
wyłączy (D-036). Rekruterzy z rolą administratora mogą więc testować ekran, nie odcinając właściciela.

Warunek po stronie Google: aplikacja OAuth jest w trybie Testing, więc adres musi być też na liście testerów
klienta `fleet-guard-prod` (Google Cloud Console → OAuth consent screen → Test users).

Bez ekranu (np. gdy nie ma jeszcze żadnego admina): zaproszenie startowe SQL-em, jak w „Uruchomienie lokalne”
(tylko rola admin; inne role zaprasza admin funkcją `admin_invite`, którą woła ekran).

## Znane ograniczenia

- Logowanie działa tylko pod adresem produkcyjnym; podglądy Vercela odpowiadają 500, bo nie mają
  `NEXT_PUBLIC_SITE_URL` (bezpieczna porażka, D-027). Podglądy są za logowaniem Vercela.
- Aplikacja Google jest w trybie Testing: zalogują się tylko konta z listy testerów.
- Darmowy Supabase usypia projekt po 7 dniach bez aktywności (cron codziennie wykonuje lekkie zapytanie); Vercel
  Hobby uruchamia cron najwyżej raz dziennie.
- Reguły oceniają bieżący miesiąc i trzy poprzednie (Europe/Warsaw); wynik na brzegu zakresu jest najwyżej
  łagodniejszy. R-01 i R-03 liczone w miesiącach kalendarzowych; alert nie aktualizuje się po zmianie odczytów bez
  nowej transakcji.
- Tessie: jednostka licznika z `/state` nie jest opisana w dokumentacji (`TESSIE_ODOMETER_UNIT`, do potwierdzenia na
  prawdziwym aucie); waluta kosztu ładowania przyjęta jako PLN; przejazd pominięty przez Tessie przesuwa zakotwiczony
  licznik wcześniejszych przejazdów. Na produkcji synchronizacja wyłączona (brak Tesli w Tessie), demo lokalnie.
- Dwie synchronizacje Tessie w tej samej chwili mogą nadpisać nowsze wartości starszymi do następnej synchronizacji;
  kotwica łańcucha dziennika poza bazą niewdrożona (SECURITY.md, ryzyka szczątkowe).
- CSP bez `script-src` z nonce (są `frame-ancestors 'none'`, `base-uri`, `object-src` i pozostałe nagłówki; SECURITY.md, Z-16).
- Konto startowe (pierwszy admin) zmienia tylko właściciel bazy SQL-em; innych adminów może zdegradować każdy admin.
- Brak powiadomień e-mail (przypomnienie o odbiorze i zwrocie, zmiana rezerwacji przez admina, podsumowanie
  alertów): odłożone. Następny krok: dostawca poczty z umową powierzenia przetwarzania (RODO), adres nadawcy
  w domenie firmy, informacja na /prywatnosc i możliwość wyłączenia przypomnień przez pracownika.
- Brak „Przedłuż” przy trwającej rezerwacji: nowa rezerwacja od końca obecnej dawałaby fałszywe R-09 i R-10, a
  wydłużenie trwającej blokuje D-041 (do decyzji, D-050). Dziś: zwrot po czasie z alertem R-09 do wyjaśnienia.
- Cena z datą przyszłą zaczyna obowiązywać w raporcie od swojej daty, ale cena bieżąca w danych auta zmienia się
  dopiero przy następnym zapisie ceny (D-049).
- Zdjęcia aut wgrane przed poprawką S-1 (2026-12-26) mogą mieć EXIF z GPS: wgraj je ponownie (RUNBOOK).
- Seed lokalny ma osoby z arkusza jako fikcyjne konta bez hasła; na produkcji są tylko po wgraniu danych
  demonstracyjnych. Dwa auta spalinowe poza Octavią są przykładowe [Z]: numery wymyślone, a po
  `prod-demo-live.sql` model, bak i norma jak w prawdziwych Corolli 1.5 i Fabii 1.0 TSI. Do zmiany po poznaniu danych firmy.

## Źródła zdjęć

Zdjęcia aut na `/auta` pochodzą z Wikimedia Commons, wszystkie na licencji
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.pl); przerobione wersje są na tej samej licencji.
Zdjęcia pokazują model, nie konkretny egzemplarz. Pliki nie są w repozytorium.

| Auto | Zdjęcie | Autor | Zmiany |
|---|---|---|---|
| RZ 1234A | [Škoda Octavia IV Combi](https://commons.wikimedia.org/wiki/File:Škoda_Octavia_IV_Combi_Facelift_DSC_2692.jpg) | Alexander Migl | zmniejszone |
| RZ 2345B | [Toyota Corolla sedan (E210)](https://commons.wikimedia.org/wiki/File:Toyota_Corolla_nova.jpg) | ГП | wykadrowane, zmniejszone, zamazane tablice i przechodnie w tle |
| RZ 3456C | [Škoda Fabia IV](https://commons.wikimedia.org/wiki/File:Skoda_Fabia_IV_Auto_Zuerich_2021_IMG_0192.jpg) | Alexander Migl | wykadrowane, zmniejszone |
| RZ 7777E | [Tesla Model 3 (2023)](https://commons.wikimedia.org/wiki/File:Tesla_Model_3_(2023)_Auto_Zuerich_2023_1X7A1313.jpg) | Alexander-93 | zmniejszone |

## Praca z AI

Kod, analizę i dokumentację tworzyłem z Claude Code (zadanie na to pozwala i zaleca). Podział ról:

- **AI liczy i proponuje, ja weryfikuję i decyduję** (D-002, D-003). Każda liczba analizy pochodzi ze skryptu
  (`scripts/analysis/fuel_bounds.py`), który da się uruchomić ponownie; założenia są oznaczone [Z] i ZAŁ-n.
  Propozycje zmian podejścia agent zgłasza przed implementacją; w dzienniku decyzji każdy wpis ma pole „Skąd pomysł”
  (mój / propozycja AI przyjęta / zmieniona i jak).
- **Konfiguracja w repozytorium** (D-014, D-016): krótki `CLAUDE.md` (komendy, decyzje niewidoczne w kodzie,
  pułapki, sposób pracy), reguły ścieżkowe w `.claude/rules/` (SQL i kod TS), reguły odmowy w
  `.claude/settings.json` (odczyt `.env*`, reset i zapis do produkcyjnej bazy, `config push`), skille
  `/nowa-regula` i `/incydent` na zadanie na żywo.
- **Kontrola jakości niezależna od AI:** testy przed poprawką przy zmianach uprawnień i reguł (najpierw czerwony
  test), golden z danymi zadania, meta-testy konfiguracji bazy, CI przy każdym pushu, pre-commit (lint, typecheck).
- **Przegląd bezpieczeństwa:** agent `security-reviewer` (tylko odczyt) po każdej fazie; jego ustalenia i moje
  decyzje są w dzienniku (np. D-030, D-032, D-034, D-035) i w SECURITY.md (ryzyka szczątkowe).
- **Produkcja tylko ręcznie:** `db push`, `git push` i zmiany w panelach robię ja. Reguły odmowy łapią podstawowe
  formy poleceń zapisu do produkcji, więc to ograniczenie wygody agenta, nie zabezpieczenie; resztę pilnuje
  procedura (RUNBOOK) i pytanie przed każdym zapisem.

## Zmiany względem analizy

- **Pracownik widzi alerty, w których jest osobą powiązaną, i może je wyjaśnić** (D-054; analiza Z-08: alerty
  widzą tylko admin i księgowość).
  - Co zmieniłem: `/wyjasnienia` przez funkcję `my_alerts()` z maskowaniem w bazie: reguła, auto, okres, podstawa
    powiązania, liczba innych osób; bez danych źródłowych i bez nazwisk. Wyjaśnienie czyta tylko admin; zamknięcie
    alertu z nieprzeczytanym wyjaśnieniem wymaga potwierdzenia.
  - Dlaczego: osoba powiązana może przedstawić swoją wersję w aplikacji, a admin ma ją przy zamknięciu. Tabele
    alertów dalej tylko dla admina i księgowości. Koszt: pracownik wie, że jego okres rezerwacji ma alert.
- **Raport kosztów osoba × auto** (D-044; analiza: „Celowo nie budujemy: rankingów i statystyk na osobę”).
  - Co zmieniłem: w /raporty (admin i księgowość) koszt przejazdów na osobę i auto za okres: km × norma spalania auta
    × cena, z sumą okresu i eksportem CSV. Opis na /prywatnosc.
  - Dlaczego: rozliczenie kosztów przejazdów na pracownika. Koszt wynika z kilometrów i normy auta, a nie ze
    spalania osoby, więc raport nie ocenia stylu jazdy. Koszt: zestawienie danych osobowych dla dwóch ról.
- **Mapa miejsca postoju i wspólna lista celów** (D-042; analiza: „Celowo nie budujemy: lokalizacji i map”, cel jako
  wolny tekst).
  - Co zmieniłem: cel wybiera się z listy wspólnej dla wszystkich (kilka naraz, zapis po przecinku w tej samej
    kolumnie), a cel z „Inne” dopisuje się do listy (ostrzeżenie pod polem; usuwa admin). Pod celem mapa
    OpenStreetMap ze stałym miejscem postoju wybranego auta (`vehicles.parking_*`, ustawia admin).
  - Dlaczego: szybszy wybór celu na telefonie i jasne miejsce odbioru auta. To miejsce firmy, nie położenie auta:
    danych lokalizacyjnych z Tessie dalej nie zapisujemy (Z-14). Koszt: przeglądarka pobiera mapę z OSM (adres IP).
- **Zasada anulowania rezerwacji: przeszłości nie da się zmienić** (D-039, D-040, D-041; analiza Z-05: anulować
  można także rozpoczętą, nieodebraną rezerwację, a admin rezerwuje bez progów, także wstecz).
  - Co zmieniłem: przez aplikację i REST zakończonej rezerwacji nikt, także admin, nie anuluje ani nie skraca;
    jedyny wyjątek to funkcja poprawki admina (niżej). Rezerwacja liczy się jako rozpoczęta już 30 min przed
    początkiem; od tej chwili jej okres można tylko skracać, a anulowanie nie nadaje statusu „anulowana”, tylko
    zwalnia ją: skraca do teraz (przed początkiem do jednej sekundy), więc auto jest wolne, a reguły dalej widzą ten
    czas. Zwolnionej rezerwacji nie da się odebrać; ekran pokazuje ją w historii jako „Zwolniona”. Rezerwacji wstecz
    (ponad 15 min) nie tworzy ani nie przesuwa nikt, także admin. Cudzą rozpoczętą albo zakończoną rezerwację admin
    może tylko skrócić albo anulować funkcją z obowiązkowym komentarzem zapisanym w dzienniku; własnej nie zmienia.
  - Dlaczego: audyt bezpieczeństwa (A-01) pokazał, że anulowanie albo skrócenie rezerwacji po fakcie usuwało osobę
    z alertu, a alert wskazywał sąsiednie osoby (także admina, który mógł potem zamknąć go sam). Przegląd poprawki
    znalazł te same skutki przez rezerwację wstecz admina, przesunięcie w funkcji admina i anulowanie w 30 min przed
    początkiem, gdy tankowanie już było pokryte tą rezerwacją (D-040), a potem przez wydłużenie rozpoczętej rezerwacji
    i odbiór zwolnionej (D-041). Pozostała wąska luka admina: SECURITY.md.
- **Nowa reguła R-09 „zwrot po czasie”** (D-034; analiza §4 ma R-01–R-08): alert przy zwrocie ponad 30 min po końcu
  rezerwacji, przy aucie bez zwrotu ponad 30 min po końcu i przy zwrocie wpisanym przez inną osobę (admin). Do tego
  przedział wydanie–zwrot pokrywa zdarzenia najwyżej do początku następnej rezerwacji auta, a okres rezerwacji nie
  pokrywa zdarzeń, gdy auto jest wydane komuś innemu. Dane zadania nie wywołują R-09 (golden: nadal 9 alertów).
- **Domeny firmowe (`allowed_domains`) zmienia tylko właściciel bazy** (SQL Editor), a nie administrator w aplikacji
  (plan zakładał, że admin zarządza obiema listami dostępu, D-026). Domena to konfiguracja wdrożenia, zmienia się
  rzadko, a każda funkcja wołana przez API to dodatkowa powierzchnia ataku. Admin widzi listę domen; zmiany trafiają
  do dziennika. Zaproszeniami admin zarządza w aplikacji (`/uzytkownicy`). (D-030)
- **Rezerwacja pokrywa zdarzenie według `period_set_at`, nie `created_at`** (analiza §4: „rezerwacja utworzona po
  zdarzeniu go nie pokrywa”). Okres rezerwacji można zmienić, więc reguły porównują zdarzenie z chwilą ostatniego
  ustawienia okresu; wynik przeglądu bezpieczeństwa F3 (W1, D-030). Od F4 skrócenie okresu (wcześniejszy zwrot) nie
  zmienia `period_set_at`: skrócona rezerwacja niczego nowego nie pokrywa, a inaczej tankowanie w trakcie jazdy
  wypadłoby z pokrycia po wcześniejszym zwrocie (D-031).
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
  bilansem; poprzedni zostaje do zamknięcia z komentarzem (D-033).
- **Tessie na produkcji wyłączone** (analiza §7: integracja z atrapą i cronem). Firma nie ma Tesli w Tessie, a atrapa
  na produkcji wprowadziłaby fikcyjne dane do prawdziwej bazy; synchronizację pokazujemy lokalnie, kod działa
  z prawdziwym API po podaniu tokenu, VIN-u i jednostki licznika (D-035).
- **Autor cudzej rezerwacji jest osobą powiązaną z alertem** (analiza §5, Z-07: „dwie pary oczu”; przegląd
  bezpieczeństwa F8, D-036). Admin może zarezerwować auto dla innej osoby; skoro mógł nim jeździć
  w jej okresie, nie zamyka sam alertu, który wskazuje tę rezerwację.
- **Konto startowe chronione przed innymi adminami** (analiza §5 ma Z-01 i Z-07, bez nadużyć admina wobec
  innych adminów; SECURITY.md Z-18). Konta, które przyjęło zaproszenie startowe, żaden admin nie degraduje ani nie wyłącza; zmienia
  je tylko właściciel bazy (przegląd F8, D-036).
- **Nagłówki bezpieczeństwa i strona `/prywatnosc`** (analiza §5 nie wymienia nagłówków; §3 „Prywatność”): nagłówki przeciw osadzaniu
  w ramce i strona informacyjna dla pracowników doszły w F8 (D-036); analiza przewidywała informację o celu
  i zakresie jako krok organizacyjny przed startem aplikacji, strona jej nie zastępuje.
- **Nowa reguła R-10 „zdarzenie w rezerwacji bez wydania”** (D-037; analiza §4 ma R-01–R-08). Rezerwacja „pokrywa”
  zdarzenia także wtedy, gdy auta nikt nie odebrał, więc tankowanie, przejazd albo ładowanie w takiej rezerwacji nie
  dawało R-02, R-06 ani R-07. R-10 sprawdza rezerwacje ze statusem „zarezerwowana” po końcu okresu (+30 min), bez
  ładowania na ładowarce firmowej; jeden alert na rezerwację, osoby powiązane: osoba z rezerwacji i jej autor.
  Zamyka lukę z przeglądu bezpieczeństwa F8 (admin jeździ w rezerwacji założonej dla innej osoby). Dane zadania nie
  wywołują R-10 (golden: nadal 9 alertów).
- **Dane demonstracyjne z zadania na produkcji** (analiza zakłada produkcję z danymi firmy; D-035 nie wpuszcza na nią
  atrapy Tessie). Produkcja nie ma jeszcze prawdziwych danych, więc właściciel bazy może ręcznie wgrać dane z zadania
  z fikcyjnymi kontami `@przyklad.invalid` („(demo)”, bez możliwości logowania) i w całości je usunąć osobnym
  skryptem. Wgranie i usunięcie zostają w dzienniku zmian (D-038, „Dane demonstracyjne na produkcji”). Historia
  od września i przejazdy do stycznia 2027 (D-062) dodają 4 alerty spoza zadania; dane zadania i golden bez zmian.
- **Historia cen paliwa** (D-049; analiza i D-044: cena bieżąca auta, bez historii). Raport kosztów liczy użycie po
  cenie obowiązującej w dniu wydania auta; zmiana ceny nie przelicza zamkniętego miesiąca, a cena wstecz jest jawna
  i w dzienniku zmian.
- **Admin przenosi i anuluje cudze przyszłe rezerwacje** (D-048; analiza Z-05 i D-040: admin tylko skraca albo
  anuluje rozpoczętą). Nowa funkcja bazy zmienia rezerwację przed odbiorem (ponad 30 min przed początkiem): inne auto,
  inny termin albo anulowanie, zawsze z powodem w rezerwacji i w dzienniku. Rozpoczętej dalej tylko skraca.
- **Moderacja wspólnej listy celów** (D-047; D-042: usuwa admin SQL-em). Admin ukrywa i poprawia cele w aplikacji,
  limit 5 nowych celów na dobę na osobę, lista według liczby użyć.
- **Naklejka QR na aucie** (D-050; D-043: kod QR tylko na telefonie pracownika). Link z id auta, bez tokenu; po
  zalogowaniu prowadzi do odbioru, zwrotu albo rezerwacji tego auta. Wydanie przez admina zostaje dla wyjątków.
- **Retencja przez pseudonimizację** (D-060; analiza: „przechowywanie do zamknięcia sprawy i roszczeń”, bez
  mechanizmu). Dane starsze niż okres (domyślnie 24 miesiące, najmniej 13) tracą stację, paragon, powiązanie
  z rezerwacją, godziny przejazdów i autora odczytu; kwoty, litry i km zostają. Domyślnie wyłączona; rezerwacji
  nie ruszamy.
- **Kod QR wydania ważny 15 minut** (D-046; D-043: do końca rezerwacji) i tylko dla osoby, która nadal może jeździć.
