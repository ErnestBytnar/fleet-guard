# RUNBOOK: Fleet Guard

Procedury operacyjne. Konfiguracja produkcji (Supabase, Vercel, Google) jest w README („Wdrożenie”) i SECURITY.md
(„Konfiguracja produkcji poza repozytorium”). Ten plik rośnie z kolejnymi fazami.

## Wdrożenie: najpierw baza, potem aplikacja

Wypchnięcie na `main` od razu wdraża aplikację na Vercel. Kod z nową migracją, wdrożony przed migracją, woła
funkcje i kolumny, których produkcyjna baza jeszcze nie ma. Dlatego kolejność jest stała:

1. **Lokalnie zielono:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm test:api`,
   `pnpm test:e2e` (przy `pnpm dev`). Commity gotowe, **bez** `git push`.
2. **Migracje na produkcję (robi właściciel projektu, z zalogowanym CLI):**
   ```
   pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run   # lista migracji do wysłania
   pnpm supabase db push --remote=grnwlieuukxdcplsovai
   ```
   **Cel zawsze jawnie:** CLI nie jest zlinkowane (`supabase link`), a bez `--remote` celuje w bazę **lokalną**
   (gołe `db push` wyśle migracje do lokalnego stosu, gołe `--remote` kończy się `ProjectRefNotLinkedError`).
   Produkcja to wyłącznie projekt `grnwlieuukxdcplsovai` (ten sam w `NEXT_PUBLIC_SUPABASE_URL` na Vercel i w
   `check:prod-auth`); inny projekt na koncie Supabase nią nie jest. Pierwsza linia wyniku ma brzmieć
   `Target: project grnwlieuukxdcplsovai`; inny cel = przerwij. Wymaga `supabase login` (token konta, nie hasło bazy).
   Nigdy `--include-seed` (seed włącza rejestrację e-mailem). Migracje piszemy zgodne wstecz: stara wersja
   aplikacji musi działać na nowej bazie, bo przez chwilę działają razem.
3. **Sprawdzenie bazy:** `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`.
4. **Dopiero teraz `git push`** na `main`. CI (`check`, `db`) i wdrożenie Vercel: `gh run list --branch main`,
   status „Vercel” przy commicie.
5. **Dane jednorazowe** (jeśli faza je wprowadza), ręcznie w panelu Supabase (SQL Editor), np. auta:
   `supabase/prod-vehicles.sql` (idempotentny, kończy się zapytaniem kontrolnym).
6. **Sprawdzenie aplikacji:** logowanie kontem zaproszonym i kontem bez zaproszenia (odmowa), ekran rezerwacji.

Commit z nową migracją nie trafia na `main`, dopóki migracja nie jest na produkcji. Zmiana tylko w aplikacji
(bez migracji) może iść od razu przez `git push`.

## Wdrożenie F5–F6 (import CSV, reguły, alerty)

Sześć nowych migracji: `20261213225643_f5_fuel_import`, `20261213230931_f6_alert_recording`,
`20261213232819_f6_coverage_actual_usage`, `20261213234210_f6_review_import_numbers`,
`20261213235354_f6_coverage_until_next_reservation`, `20261213235651_f6_rules_checked_in_by`. Dopisują obiekty, podmieniają
funkcje i dodają CHECK `<> NaN` na `fuel_transactions` (tabela na produkcji jest pusta albo bez NaN); stara wersja
aplikacji (F4) działa na nowej bazie.

1. Lokalnie zielono (krok 1 wyżej) oraz `pnpm test:golden`.
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie te sześć migracji; potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: nowe wiersze (EXECUTE na
   `record_alerts` tylko `service_role`, na `import_fuel_transactions` tylko `authenticated`, kolumny rezerwacji
   czytane kluczem secret bez `purpose`) mają `ok = true`.
4. Vercel → Settings → Environment Variables: `SUPABASE_SECRET_KEY` = klucz secret projektu (Supabase → Project
   Settings → API Keys → Secret keys; najlepiej osobny klucz o nazwie np. `vercel-rules`, żeby dało się go wymienić
   bez ruszania innych), środowisko **tylko Production**, oznaczony jako **Sensitive**. Bez niego aplikacja działa,
   ale reguły się nie uruchamiają.
5. `git push` na `main` (wdrożenie zbuduje się już z kluczem).
6. Sprawdzenie aplikacji: admin wgrywa mały plik CSV (np. jedna transakcja z zadania), raport pokazuje „Nowe 1”;
   ponowne wgranie: „Ten plik był już wgrany”; „Alerty” → „Uruchom reguły” kończy się komunikatem, a nie błędem
   klucza; eksport CSV z „Raporty” otwiera się w Excelu z polskimi znakami. Dane z importu na produkcji są
   prawdziwe: plik testowy wgrywaj tylko, jeśli firma się na to zgadza (transakcji nie da się usunąć z aplikacji).

## Wdrożenie F7 (Tessie, cron)

Dwie nowe migracje: `20261214142457_f7_tessie_sync` (tabela `sync_runs`, funkcje `public.record_tessie_sync` z EXECUTE
tylko dla `service_role` oraz `private.sync_instant` i `private.sync_number`) i `20261214144508_f7_review_fixes`
(ta sama funkcja zapisuje tylko dla aktywnego auta). Nie zmieniają istniejących tabel ani funkcji F1–F6, więc aplikacja F6
działa na nowej bazie.

1. Lokalnie zielono (krok 1 wyżej) oraz `pnpm test:golden`; `pnpm test:e2e` przy `pnpm dev` z `TESSIE_MODE=mock`.
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie te dwie migracje; potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
3. **Dane jednorazowe** (SQL Editor), tylko gdy jest prawdziwa Tesla w Tessie: VIN auta, ten sam co `TESSIE_VIN`:
   ```sql
   update public.vehicles set tessie_vin = '<VIN z Tessie>' where plate = 'RZ 7777E' and kind = 'ev';
   select plate, tessie_vin from public.vehicles where kind = 'ev';
   ```
4. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: nowe wiersze F7 (EXECUTE na
   `record_tessie_sync` tylko `service_role`, RLS na `sync_runs`) mają `ok = true`. Wiersz „Tesla z VIN” jest
   `true` dopiero po kroku 3; bez prawdziwej Tesli zostaje `false` (oczekiwane).
5. Vercel → Settings → Environment Variables, środowisko **tylko Production**:
   - `CRON_SECRET`: losowy, co najmniej 16 znaków (np. `node -e "console.log(crypto.randomBytes(32).toString('hex'))"`),
     **Sensitive**. Vercel sam wysyła go w nagłówku crona. Bez niego endpoint crona odrzuca każde żądanie (cron nie
     działa, ale nic nie jest otwarte);
   - `TESSIE_MODE`: **puste (nie ustawiaj zmiennej)**, D-035: firma nie ma Tesli w Tessie, synchronizacja jest
     wyłączona, a cron robi tylko lekkie zapytanie do bazy (podtrzymanie projektu). `mock` w produkcji jest
     zablokowane w kodzie (Z-11). Demo synchronizacji: lokalnie (README, „Tesla i Tessie”);
   - dopiero gdy będzie prawdziwa Tesla: `TESSIE_MODE=real`, `TESSIE_API_TOKEN` (**Sensitive**, otwiera auto: Z-10,
     procedura wymiany w SECURITY.md), `TESSIE_VIN`, `TESSIE_ODOMETER_UNIT` (`mi` albo `km`, sprawdzone na aucie;
     bez niej synchronizacja jest wyłączona), `TESSIE_COMPANY_LOCATION` (`szerokość,długość[,promień m]`).
6. `git push` na `main`. Vercel rejestruje cron z `vercel.json` przy wdrożeniu produkcyjnym (Settings → Cron Jobs:
   `/api/cron/tessie-sync`, `0 5 * * *`).
7. Sprawdzenie:
   - `curl -i <adres aplikacji>/api/cron/tessie-sync` → 401 (bez sekretu);
   - Vercel → Cron Jobs → „Run” (albo `curl -H "Authorization: Bearer <CRON_SECRET>" …/api/cron/tessie-sync`) →
     200 z `"database":true,"tessie":"disabled"`; 503 oznacza, że baza nie odpowiedziała (sprawdź `SUPABASE_SECRET_KEY`);
   - `curl -i <adres aplikacji>/api/mock/tessie/5YJ3E7EA1PF000777/drives` → 404 (atrapa wyłączona w produkcji);
   - przy `real`: Vercel → Cron Jobs → „Run”, potem ekran **Tessie** w aplikacji: wpis „Zakończona” z liczbami
     przejazdów; przy błędzie kod (np. „Tessie odrzuciło token”) bez szczegółów technicznych;
   - pierwsza synchronizacja na prawdziwym aucie: przed ustawieniem `TESSIE_ODOMETER_UNIT` porównaj surowy
     `vehicle_state.odometer` z `/state` (panel Tessie) z licznikiem na ekranie auta; po synchronizacji licznik
     w historii ma się zgadzać z autem. Zła jednostka: unieważnij odczyt `tesla_api` (admin) i popraw zmienną.

## Wdrożenie F8 (zaproszenia, ochrona konta startowego, autor rezerwacji w alertach, nagłówki, prywatność)

Dwie nowe migracje, obie zgodne wstecz (stara wersja aplikacji działa na nowej bazie):
- `20261214160352_f8_protect_bootstrap_admin`: `create or replace` funkcji `admin_set_role` i `admin_set_active`
  z odmową dla konta startowego (uprawnienia bez zmian);
- `20261214160802_f8_rules_reservation_created_by`: `grant select (created_by) on public.reservations to service_role`.
  Nowa aplikacja (silnik reguł) czyta tę kolumnę: **bez tej migracji reguły na produkcji kończą się błędem 42501**.

1. Lokalnie zielono (krok 1 na górze) oraz `pnpm test:golden`.
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie te dwie migracje; potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql` oraz sprawdzenie, że konto startowe
   istnieje (inaczej ochrona nie ma kogo chronić):
   ```
   select i.email, i.used_at is not null as used, p.is_active, r.role
     from public.invitations i left join public.profiles p on p.id = i.used_by
     left join public.user_roles r on r.user_id = i.used_by
    where i.bootstrap;
   ```
4. `git push` na `main`.
5. Sprawdzenie aplikacji:
   - admin → Alerty → „Użytkownicy i zaproszenia”: konto startowe z oznaczeniem i bez formularzy (gdy ogląda je
     inny admin), ważne zaproszenia, domeny;
   - Alerty → „Uruchom reguły”: bez błędu (silnik czyta `created_by`);
   - `curl -sI <adres aplikacji>/login`: `x-frame-options: DENY`, `content-security-policy: frame-ancestors 'none'; …`;
   - `<adres aplikacji>/prywatnosc` bez logowania.
6. **Konta rekruterów:** dla każdego adresu zaproszenie z rolą (Administrator / Pracownik) na ekranie użytkowników
   i dopisanie adresu do testerów klienta OAuth `fleet-guard-prod` (Google Cloud Console → OAuth consent screen →
   Test users). Po pierwszym logowaniu zaproszenie ma stan „Wykorzystane”, a konto właściwą rolę.

## Wdrożenie po audycie (D-039, A-03, D-040, D-041)

Cztery nowe migracje, wszystkie zgodne wstecz (stara wersja aplikacji działa na nowej bazie; nowe kody FG006–FG009 pokazuje
wtedy ogólnym komunikatem, a przycisk „Anuluj” przy zakończonej rezerwacji dostaje odmowę FG012):
- `20261215145125_d039_reservation_past_protection`: kolumny `correction_reason`, `corrected_by`, `corrected_at`
  w `reservations`; trigger `reservations_rules` (FG006–FG008); `cancel_reservation` skraca rozpoczętą rezerwację;
  nowa funkcja `admin_amend_reservation` (EXECUTE tylko `authenticated`);
- `20261215150015_a03_import_hidden_chars_min_date`: `import_fuel_transactions` odrzuca znaki niewidoczne i daty
  sprzed 2020 roku (uprawnienia bez zmian);
- `20261215151558_d040_reservation_start_window`: trigger `reservations_rules` (FG001 także dla admina, „rozpoczęta”
  od 30 min przed początkiem), `cancel_reservation` (w tym oknie skraca), `admin_amend_reservation` tylko skraca albo
  anuluje (uprawnienia bez zmian). Stara wersja aplikacji: anulowanie w ostatnich 30 min skraca zamiast anulować
  i pokazuje „Rezerwacja zakończona” (nowa: „Rezerwacja zwolniona”);
- `20261215154402_d041_started_shrink_only_released`: kolumna `released_at` w `reservations` (bez UPDATE dla ról
  API); trigger: rozpoczętą rezerwację (od 30 min przed początkiem) można tylko skracać (FG008, także admin);
  `cancel_reservation` ustawia `released_at`; `check_out` odmawia zwolnionej (FG019). Uprawnienia funkcji bez zmian.
  Stara wersja aplikacji pokazuje zwolnioną jako aktywną, a próba odbioru kończy się ogólnym komunikatem (FG019).

1. Lokalnie zielono (krok 1 na górze) oraz `pnpm test:golden` (9 alertów).
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie te cztery migracje (w kolejności jak wyżej); potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: nowy wiersz
   „EXECUTE na admin_amend_reservation (D-039)” = `authenticated`; wiersz „kolumny rezerwacji czytane kluczem
   secret” oczekuje teraz także `created_by` (od F8; wcześniej kontrola pokazywała niezgodność).
4. `git push` na `main`.
5. Sprawdzenie aplikacji: „Moje rezerwacje” → rezerwacja nieodebrana po końcu bez przycisku „Anuluj”; trwająca
   albo zaczynająca się za mniej niż 30 min, nieodebrana, ma „Zakończ rezerwację”, a po nim trafia do historii
   jako „Zwolniona”, bez odbioru. Import pliku z wierszem z 2019 roku: wiersz odrzucony z opisem.

Poprawka cudzej rozpoczętej albo zakończonej rezerwacji (inny admin niż osoba z rezerwacji i jej autor; ekranu nie ma):
`select public.admin_amend_reservation('<id>', null, true, '<komentarz 10–500 znaków>');` (anulowanie, tylko
nieodebrana) albo z krótszym okresem `tstzrange(...)` i `false` (D-040: nowy okres w starym, początek najpóźniej
30 min od teraz), przez API sesją admina. Komentarz trafia do dziennika.
W SQL Editorze (właściciel bazy) funkcja odmówi, bo nie ma tam sesji admina; tam zmiana idzie zwykłym UPDATE
z pominięciem kontroli i też trafia do dziennika (z rolą właściciela).

## Dane demonstracyjne (dane z treści zadania)

Bez migracji: dwa skrypty do SQL Editora, opis w README („Dane demonstracyjne na produkcji”).

1. Przed wgraniem, tylko odczyt: czy na autach demo są prawdziwe dane z listopada 2026 albo odczyty licznika Octavii
   (wtedy skrypt przerwie się bez zmian albo reguły dadzą inną liczbę alertów niż 9):
   ```
   pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only "select v.plate, (select count(*) from public.reservations r where r.vehicle_id = v.id and r.period && '[2026-11-01,2026-12-01)'::tstzrange) as rezerwacje_11_2026, (select count(*) from public.odometer_readings o where o.vehicle_id = v.id) as odczyty, (select count(*) from public.fuel_transactions f where f.vehicle_id = v.id) as transakcje from public.vehicles v order by v.plate"
   ```
2. SQL Editor: `supabase/prod-demo-data.sql` → Run; tabela kontrolna jak w README.
3. Aplikacja: Alerty → „Uruchom reguły” → 9 nowych alertów.
4. Usunięcie (gdy demo przestanie być potrzebne): SQL Editor: `supabase/prod-demo-data-remove.sql` → Run; zera.

## Dane demonstracyjne: aplikacja jak w codziennym użyciu (D-062)

Bez migracji i bez `git push`. Kolejność skryptów w SQL Editorze: `prod-vehicles.sql` → `prod-demo-data.sql` →
`prod-demo-history.sql` → `prod-demo-live.sql`. Ostatni sprawdza, czy poprzednie są wgrane, i inaczej przerywa się bez zmian.

1. Przed wgraniem, tylko odczyt: które skrypty demo już są i kiedy było ostatnie prawdziwe zdarzenie auta.
   ```
   pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only "select v.plate, count(*) filter (where r.id::text like '30000000-%') as zadanie, count(*) filter (where r.id::text like 'd3000000-%') as historia, count(*) filter (where r.id::text like 'e3000000-%') as live, count(*) filter (where r.id::text !~ '^(3|d3|e3)0+-0000-4000-8000-') as prawdziwe_rezerwacje, (select max(o.read_at) from public.odometer_readings o where o.vehicle_id = v.id and o.voided_at is null and o.id::text !~ '^(5|d5|e5)0+-0000-4000-8000-') as ostatni_prawdziwy_odczyt from public.vehicles v left join public.reservations r on r.vehicle_id = v.id group by v.id, v.plate order by v.plate"
   ```
   `zadanie` i `historia` mają być większe od zera (historia na każdym aucie), `live` równe 0. Prawdziwe dane nie
   blokują wgrania: przejazdy demo auta sprzed jego ostatniego prawdziwego zdarzenia są pomijane.
2. SQL Editor: `supabase/prod-demo-live.sql` → Run. W tabeli na końcu `wiersze` = `pelny_zestaw`: 4 osoby, 15 celów,
   21 albo 24 ceny, 97 rezerwacji, 78 wydań, 156 odczytów, 13 transakcji, 30 przejazdów, 22 ładowania. Mniej oznacza
   prawdziwe dane na aucie (kolumna `uwagi`) albo uruchomienie po terminie przyszłej rezerwacji (pierwsza 29.12, 8:00).
   Ponowne uruchomienie nic nie zmienia.
3. Aplikacja: Alerty → „Uruchom reguły” → 4 nowe alerty (R-04, R-08, R-09, R-10); razem z zadaniem 13.
4. Zdjęcia: `/auta/<id>` → wgraj plik z `.private/zdjecia-aut/` o nazwie jak numer rejestracyjny. Autorzy i licencje:
   README, „Źródła zdjęć”.
5. Sprawdzenie: Raporty za listopad i grudzień (koszty, zajętość), kalendarz rezerwacji na styczeń, `/auta`.

Usunięcie: najpierw `supabase/prod-demo-live-remove.sql`, potem w razie potrzeby `prod-demo-history-remove.sql`
i `prod-demo-data-remove.sql` (w innej kolejności te dwa przerwą się z komunikatem). Skrypt przywraca też poprawione
wartości historii i aut, jeśli admin ich nie zmienił. Przerywa się, gdy alert z tych danych jest już zamknięty,
w sprawie albo z wyjaśnieniem. Zdjęcia usuwa się na `/auta/<id>`.

## Cofnięcie

- **Aplikacja:** Vercel, Deployments, poprzedni deployment, „Promote to Production” (rollback). Działa od razu,
  bo migracje są zgodne wstecz.
- **Baza:** migracji nie cofamy edycją ani `db reset` na produkcji. Błąd naprawia nowa migracja (najpierw test
  lokalnie), wysłana według kroków wyżej.

## Wdrożenie D-042 (lista celów, miejsce postoju)

Jedna migracja, zgodna wstecz (stara wersja aplikacji nie czyta nowych kolumn ani tabeli):
- `20261217122823_d042_reservation_purposes_vehicle_parking`: tabela `reservation_purposes` z RLS (czyta członek,
  dopisuje pracownik i admin, usuwa admin; trigger normalizacji i dziennika); kolumny `parking_lat`, `parking_lng`,
  `parking_label` w `vehicles` (INSERT i UPDATE dla `authenticated`, zapis tylko polityką admina).

1. Lokalnie zielono (krok 1 na górze) oraz `pnpm test:golden` (9 alertów).
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie tę jedną migrację;
   potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: wszystkie
   wiersze `ok = true` (bez nowych wierszy; „tabele public bez RLS” = 0).
4. SQL Editor: ponownie `supabase/prod-vehicles.sql` (idempotentny): ustawia parking firmy autom bez miejsca postoju
   i dodaje cele z zadania; kontrola pokazuje kolumnę `parking_label`. Prawdziwe współrzędne parkingu: UPDATE
   `parking_lat`, `parking_lng`, `parking_label` (zmiana w dzienniku).
5. `git push` na `main`.
6. Sprawdzenie aplikacji: `/rezerwuj` → wybór auta pokazuje mapę „Gdzie odebrać auto”; „Inne” z nowym celem →
   po zapisaniu cel jest na liście; `curl -sI <adres aplikacji>/login`: CSP z `frame-src https://www.openstreetmap.org`.

Usunięcie wpisu z listy celów (moderacja; ekranu nie ma): w SQL Editorze
`delete from public.reservation_purposes where name = '<nazwa>';` (trafia do dziennika zmian). Rezerwacje z tym
celem zostają bez zmian.

## Wdrożenie D-043 (wydanie auta przez kod QR)

Jedna migracja, zgodna wstecz (`check_out` ma tę samą sygnaturę, uprawnienia i zachowanie; logika przeniesiona do
`private.check_out_core`):
- `20261217124613_d043_handover_qr`: tabela `private.handover_tokens` (RLS, bez uprawnień ról API); funkcje
  `issue_handover_token(uuid)`, `handover_preview(text)`, `check_out_by_token(text, numeric)` (EXECUTE tylko
  `authenticated`, rola sprawdzana w środku).

1. Lokalnie: `pnpm lint`, `pnpm typecheck`, `pnpm test:db` (meta-test: trzy nowe funkcje na liście dozwolonych).
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: dokładnie ta jedna migracja; potem bez `--dry-run`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: wszystkie
   wiersze `ok = true`.
4. `git push` na `main` (nowa zależność `qrcode`; Vercel instaluje ją z lockfile).
5. Sprawdzenie: pracownik w oknie odbioru → „Pokaż kod do wydania (QR)”; admin skanuje telefonem → `/wydanie/…`
   z osobą, autem i okresem → licznik → „Wydaj auto”; ponowne zeskanowanie → „Kod już użyty”; pracownik otwierający
   link → „Ten kod skanuje administrator floty”.

## Wdrożenie D-044 (/auta, zdjęcia aut, raport kosztów)

Jedna migracja, zgodna wstecz (stara wersja aplikacji nie czyta nowych kolumn; nowy trigger odrzuca tylko
wyłączenie auta z przyszłą albo trwającą rezerwacją):
- `20261217133643_d044_vehicle_admin_photos_costs`: typ `vehicle_body_type`; kolumny `body_type`, `energy_kwh_100km`,
  `fuel_price_pln`, `photo_path` w `vehicles` (INSERT i UPDATE dla `authenticated`, w tym UPDATE `plate`; zapis tylko
  polityką admina); trigger `vehicles_deactivation_guard` (FG031); prywatny bucket `vehicle-photos` (3 MB,
  JPG/PNG/WebP) i trzy polityki na `storage.objects` (odczyt: aktywny członek; zapis i usuwanie: admin).

1. Lokalnie: `pnpm lint`, `pnpm typecheck`, `pnpm test:db`, `pnpm test:golden` (9 alertów).
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: dokładnie ta jedna migracja; potem bez `--dry-run`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: wszystkie
   wiersze `ok = true`, w tym „publiczne buckety Storage” = 0 (bucket `vehicle-photos` jest prywatny).
4. SQL Editor: ponownie `supabase/prod-vehicles.sql` (idempotentny): uzupełnia puste typ nadwozia, cenę i zużycie
   Tesli; kontrola pokazuje kolumny `body_type`, `energy_kwh_100km`, `fuel_price_pln`.
5. `git push` na `main`.
6. Sprawdzenie: Alerty → skrót „Auta” → edycja auta ze zdjęciem (JPG do 3 MB) → miniatura na liście i w formularzu
   rezerwacji; „Wyłącz auto” przy aucie z przyszłą rezerwacją → komunikat; Raporty → „Koszty przejazdów” → okres →
   tabela z sumą → „Koszty CSV”.


## Wdrożenie fazy 10 (analiza stanu: D-046–D-050)

Pięć nowych migracji, w tej kolejności, zgodne wstecz poza jednym wyjątkiem opisanym niżej:
- `20261226173744_d046_handover_qr_hardening`: kod QR ważny 15 min (FG028), wydanie po kodzie tylko osobie, która
  może jeździć (`private.can_drive`, FG029), trigger dziennika na `private.handover_tokens` (bez `token_hash`).
  Wyjątek: do `git push` stara aplikacja nie zna statusu podglądu `blocked` i dla takiego kodu pokaże błąd strony
  zamiast komunikatu (wydania i tak nie będzie).
- `20261226174136_d047_purposes_moderation_vehicle_lock`: ukrywanie celów, licznik użyć, limit 5 nowych na dobę
  (FG032), znaki formatujące odrzucone, odczyt celów bez `created_at` (stara aplikacja czyta tylko `name`); trigger
  blokady auta przy zapisie rezerwacji (FG017).
- `20261226174901_d048_admin_change_upcoming_reservation`: funkcja `public.admin_change_upcoming_reservation`
  (meta-test: na liście dozwolonych).
- `20261226175716_d049_vehicle_price_history`: tabela `public.vehicle_prices` z RLS i dziennikiem, triggery zgodności
  z `vehicles.fuel_price_pln`, wpis startowy dla każdego auta z ceną (od daty dodania auta).
- `20261226183348_phase10_review_fixes`: poprawki po przeglądzie (S-11 cena wstecz, S-12 licznik celów przy odbiorze,
  S-18 licznik poza dziennikiem, S-13 stare cele ze znakami formatującymi oczyszczone, ograniczenie zwalidowane).

1. Lokalnie zielono: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm test:api`, `pnpm test:golden`
   i `pnpm test:e2e` (serwer z kluczami lokalnego stosu i `TESSIE_MODE=mock`).
2. Kontrola przed wysłaniem (tylko odczyt): `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only
   "select id, name from public.reservation_purposes where name ~ '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]'"`.
   Wynik ma być pusty. Inaczej przeliczenie licznika w D-047 zatrzyma `db push` na ograniczeniu znaków formatujących
   (sprawdzanym przy UPDATE także dla starych wierszy): najpierw usuń te cele w SQL Editorze (trafi to do dziennika).
3. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie te pięć migracji
   (w kolejności jak wyżej); potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
4. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: wszystkie
   wiersze `ok = true` („tabele public bez RLS” = 0 także z `vehicle_prices`).
5. `git push` na `main` (bez nowych zależności).
6. Zdjęcia aut wgrane przed poprawką S-1 mogą mieć EXIF z GPS: na `/auta/<id>` wgraj każde zdjęcie ponownie (nowe
   przechodzi przez usuwanie metadanych, stare jest kasowane z bucketu).
7. Sprawdzenie: Administracja → Auta → auto: karty, miejsce postoju, historia cen, „Naklejka QR do auta”;
   Administracja → Rezerwacje → rezerwacja → przeniesienie z powodem; Raporty: domyślny okres (do 10. dnia
   poprzedni miesiąc), „Pobierz wszystko” daje ZIP; kod QR w „Moje” znika po 15 min.

Commit z historią demo (`be6a467`) i skrypty `supabase/prod-demo-history*.sql` nie wymagają migracji; kontrole S-6
i S-7 przerywają wgranie przy prawdziwych tankowaniach lub ładowaniach sprzed listopada 2026 i usunięcie przy
obsłużonych alertach.

## Wdrożenie etapu 2 (D-051–D-060)

Osiem nowych migracji, w tej kolejności (funkcje D-053, D-057 i D-058 nie mają migracji):
- `20261226184951_d051_rule_versions`: wersje parametrów reguł (`rule_versions`), alert zapamiętuje wersję.
- `20261226185729_d052_save_rule_version`: zapis nowej wersji progów przez admina (what-if: `/reguly`).
- `20261226192934_d054_alert_explanations`: wyjaśnienia osób powiązanych z alertem, `close_alert(uuid, text, boolean)`
  (FG033: niewidziane wyjaśnienie bez potwierdzenia). Stara `close_alert(uuid, text)` działa dalej, więc stara
  aplikacja do `git push` zamyka alerty jak dotąd.
- `20261226213556_d055_cases`: sprawy (teczki), notatki, rejestr eksportów PDF ze skrótem SHA-256.
- `20261226214903_d056_my_data`: „Moje dane” (`export_my_data`, limit 3 na godzinę, FG034).
- `20261226220646_d059_rule_runs`: rejestr uruchomień reguł (`record_rule_run` tylko dla service_role).
  Stara aplikacja go nie woła; panel zdrowia pokaże uruchomienia od `git push`.
- `20261226221440_d060_retention`: retencja WYŁĄCZONA (`enabled = false`); nowa wersja
  `private.audit_row_change` (zmiana tylko przy fladze retencji) i `private.odometer_readings_guard` (wyjątek
  tylko przy fladze retencji). Bez włączenia nic się nie zmienia w danych.
- `20261226223415_etap2_review_fixes`: poprawki po przeglądzie (D-061): `complete_case_export` (service_role),
  sesja admina traci UPDATE na `case_exports`; warianty `close_alert`/`mark_alert_explanations_seen` z wersją.
  Uwaga na okno wdrożenia: między `db push` a `git push` stara aplikacja zapisuje skrót PDF sesją, więc eksport
  teczki zwróci błąd „Nie udało się zapisać skrótu eksportu” (pliku nie wyda). Reszta działa.

1. Lokalnie zielono: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:db`, `pnpm test:api`, `pnpm test:golden`,
   `pnpm test:e2e` i `pnpm supabase db lint`.
2. `pnpm supabase db push --remote=grnwlieuukxdcplsovai --dry-run`: lista ma zawierać dokładnie te osiem migracji
   (w kolejności jak wyżej); potem `pnpm supabase db push --remote=grnwlieuukxdcplsovai`.
3. `pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-checks.sql`: wszystkie
   wiersze `ok = true` (nowe tabele z RLS).
4. Kontrola, że retencja jest wyłączona (tylko odczyt): `pnpm supabase db query --remote=grnwlieuukxdcplsovai
   --read-only "select enabled, months from public.retention_settings"`. Wynik: `false | 24`.
5. `git push` na `main`. Nowe zależności: `pdf-lib` i `@pdf-lib/fontkit` (Vercel instaluje z lockfile); czcionki
   Noto Sans są w repozytorium (`lib/pdf/fonts`, dołączone do funkcji PDF przez `outputFileTracingIncludes`).
6. Sprawdzenie: Administracja → Zdrowie danych (po nocnym cronie „Nocny cron” w porządku); Administracja → Sprawy →
   nowa sprawa → „Pobierz PDF” i „Weryfikacja” tego pliku; Reguły → „Co by było, gdyby”; Raporty → Wykorzystanie;
   pracownik: Wyjaśnienia, „Moje dane” (kliknięcie w nazwisko); rezerwacja → „Porównaj koszt przejazdu”;
   Administracja → Retencja danych: „wyłączona”, podgląd z liczbami.

## Retencja: włączenie na produkcji (NIEODWRACALNE, osobna decyzja)

Nie jest częścią wdrożenia. Po włączeniu nocny cron trwale usuwa stacje, paragony, powiązania z rezerwacjami,
godziny przejazdów Tesli i autorów odczytów starszych niż okres. Cofnięcie tylko przez przywrócenie kopii bazy
(z utratą późniejszych zmian).

1. Decyzja prawna: okres przechowywania (najmniej 13 miesięcy; analiza: „do zamknięcia sprawy i roszczeń”),
   informacja dla pracowników.
2. Administracja → Retencja danych → podgląd: sprawdź liczby według tabel i miesięcy oraz liczbę pominiętych
   (otwarte alerty i sprawy). Dane z listopada 2026 nie mogą być na liście przy okresie 24 miesięcy.
3. Zamknij albo celowo zostaw otwarte alerty i sprawy, których dane mają zostać nietknięte.
4. Kopia zapasowa przed pierwszym przebiegiem (Supabase Dashboard → Database → Backups albo `pg_dump`).
5. Ustawienia: zaznacz „Retencja włączona”, okres, komentarz z podstawą decyzji, potwierdzenie nieodwracalności.
6. Następnego dnia: lista „Przebiegi z crona” na tym ekranie (liczba zmienionych wierszy), odpowiedź crona
   w logach Vercel (`retention: "applied"`), raporty kosztów za stare miesiące bez zmian sum.
Wyłączenie: ten sam formularz bez zaznaczenia; zatrzymuje kolejne przebiegi, nie przywraca danych.
