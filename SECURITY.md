# SECURITY.md: Fleet Guard

> Szkic z fazy analizy (F1), uzupełniony po F3 (role, dziennik, RLS, testy), F4 (wydanie, zwrot, licznik, progi) i F5–F6 (import i eksport CSV, reguły, alerty). Pełne sekcje „co zabezpieczyłem”
> i „co świadomie pominąłem” powstaną w F8. Skrócona wersja (12 zagrożeń o priorytecie K i W) jest w `docs/analiza.md` §5.

## Model zagrożeń

Priorytet: **K** łamie wymaganie bezpieczeństwa z zadania albo otwiera wszystkie dane; **W** fałszuje dowody
albo ujawnia dane osobowe; **Ś** ograniczony skutek lub trudny atak; **N** uciążliwość.
Progi oznaczone [Z] ustalone w F4 (D-031): tolerancja wstecz 15 min, rezerwacja 15 min–14 dni lokalnych, najwyżej 5 aktywnych rezerwacji na osobę, licznik najwyżej 1000 km na rozpoczętą dobę.

| ID | Aktor | Zagrożenie | Pr. | Zabezpieczenie | Test |
|---|---|---|---|---|---|
| Z-01 | pracownik | nadaje sobie rolę (UPDATE/INSERT w `user_roles`, RPC, `user_metadata`, zaproszenie, zmiana e-maila) | K | role tylko w `user_roles`, bez uprawnień zapisu dla ról API (także `service_role`); zmiana wyłącznie przez `public.admin_set_role()` (aktywny admin, nie własna rola, zawsze zostaje aktywny admin, D-017); zaproszenia tylko przez `admin_invite()`; rola i członkostwo nadawane raz przy utworzeniu konta, związane z `user_id`, nie z e-mailem (W2), i tylko gdy konto spełnia warunki hooka; roli nie czytamy z `user_metadata` (meta-test polityk). Ryzyko szczątkowe: klucz secret przejmie konto przez Auth Admin API (niżej) | pgTAP `roles_invitations`; API `permissions.test.ts`: UPDATE, upsert, RPC, `user_metadata`, zaproszenie, PATCH profilu, zmiana e-maila |
| Z-02 | zewnętrzny | logowanie kontem spoza firmy | K | tylko Google z `email_verified = true` (D-028); hook `before_user_created` domyślnie odrzuca; `allowed_domains` lub `invitations`; bez `hd` w adresie logowania (D-027 A). Ryzyko szczątkowe: zwykłe konto Google założone na adres firmowy (np. były pracownik, wspólna skrzynka) ma `email_verified = true` i przechodzi ścieżkę domenową; warunek na claim `hd` (Workspace) dodamy po poznaniu domeny, do tego czasu łagodzi je `is_active` (F3) | pgTAP hooka: domena, zaproszenie, obca, brak e-maila, `email_verified` (false, brak, zły typ, złe miejsce); API `pnpm test:api` (obca 403, dozwolona 200); produkcja `pnpm check:prod-auth` + logowanie kontem bez zaproszenia (D-029) |
| Z-03 | pracownik | odczyt cudzych liczników i paliwa | W | RLS: rezerwacje, użycia, liczniki, paliwo, przejazdy i ładowania tylko własne (przez rezerwację); zajętość przez funkcję `vehicle_availability()` (`SECURITY DEFINER`, zwraca tylko auto i okres, najwyżej 62 dni) | pgTAP `fleet_rls`; API: filtr po cudzym `id` i `user_id`, liczniki, paliwo, zajętość bez osoby |
| Z-04 | pracownik | fałszywy licznik (cofnięcie, absurdalny przyrost, przepisanie poprzedniego) | W | odczyty tylko przez `check_out()`/`check_in()` (rola bez INSERT na tabeli); trigger z blokadą auta: odczyt nie niższy niż wcześniejsze i nie wyższy niż późniejsze, przyrost najwyżej 1000 km na rozpoczętą dobę [Z], bez odczytów z przyszłości; odczyt niezmienny (także dla właściciela bazy), błędny unieważnia admin z powodem, nie własny (`void_odometer_reading()`); Tesla: łańcuch tylko z API, wpis ręczny to deklaracja do porównania (R-05); R-04 (luka między użyciami). Komunikat o cofnięciu nie podaje cudzego stanu licznika (Z-03); odczyt wyższy niż późniejszy ma osobny kod (FG025, D-032) | pgTAP `reservations_usage`; API `reservations.test.ts` (cofnięcie, 999 999, bezpośredni zapis, unieważnienie); unit R-04 |
| Z-05 | pracownik | blokowanie floty rezerwacjami | Ś | `EXCLUDE` na nakładanie; trigger dla każdej roli poza właścicielem bazy (lista wyjątków, nie lista kontrolowanych: nowa rola z prawem zapisu, np. `service_role`, jest kontrolowana; D-032): długość 15 min–14 dni lokalnych [Z], najwyżej 5 aktywnych rezerwacji [Z] (blokada doradcza na osobę przeciw wyścigowi); admin bez progów (korekty, serwis; w dzienniku); anulowanie także rozpoczętej, nieodebranej rezerwacji zwalnia auto | pgTAP `reservations_usage`; API |
| Z-06 | pracownik | rezerwacja dopisana lub zmieniona po fakcie, by „przykryć” przejazd | W | brak rezerwacji wstecz [Z: tolerancja 15 min] (trigger dla zapisów pracownika przez API, przed polityką); `created_at` i `period_set_at` nadaje baza; skrócenie okresu (wcześniejszy zwrot) nie zmienia `period_set_at`, bo niczego nowego nie pokrywa; statusy wydania i zwrotu ustawiają tylko funkcje (także admin nie ustawi `returned` bez zwrotu); pracownik nie przesuwa rezerwacji na okres, który już się zaczął; **rezerwacja pokrywa zdarzenie tylko, gdy `period_set_at` jest wcześniejsze niż zdarzenie, bez tolerancji** (chwila ostatniego ustawienia okresu, także przy korekcie admina; tolerancja ±30 min dotyczy wyłącznie krawędzi okresu, więc rezerwacja dopisana 20 min po tankowaniu w tolerancji wstecz go nie pokrywa; `lib/rules/coverage.ts`, D-032; R-02, R-06, R-07); wydanie przed początkiem nie wchodzi w cudzą nieodebraną rezerwację (FG018), więc zdarzenia z tych minut nie przypiszą się innej osobie; zmiany w dzienniku | pgTAP `fleet_rls`, `reservations_usage`, `reservations_review_fixes`; API (przesunięcie w przeszłość, `created_at`, `period_set_at` przy skróceniu i wydłużeniu, rezerwacja wstecz, status, wydanie przed początkiem); unit `coverage` (10.11 07:50, rezerwacja dopisana po fakcie); golden (F6) |
| Z-07 | admin | zamyka alert bez uzasadnienia albo we własnej sprawie | W | zamknięcie tylko przez `close_alert()`: komentarz 10–2000 znaków (`CHECK`); **admin nie zamyka alertu, w którym jest osobą powiązaną** (zasada dwóch par oczu, w firmie co najmniej 2 adminów); alertów nie da się usunąć; księgowość widzi zamknięte alerty z komentarzem. Ryzyko szczątkowe: drugie konto admina (niżej) | pgTAP `fleet_rls`; API |
| Z-08 | pracownik, księgowość | wgląd w alerty o innych (stygmatyzacja) | W | alerty widzi tylko admin i księgowość; **pracownik nie widzi alertów, także o sobie**: alert to hipoteza, a dostęp do własnych danych daje wniosek z RODO | API |
| Z-09 | admin, klucz secret | edycja lub usunięcie dziennika zmian | K | wpisy dopisuje tylko trigger; role API (także `service_role`) bez INSERT/UPDATE/DELETE/TRUNCATE, odczyt tylko admin; triggery blokują UPDATE/DELETE/TRUNCATE także właścicielowi bazy; TRUNCATE tabel audytowanych zablokowany (omijałby dziennik); łańcuch hashy z głową w `private.audit_chain_head`, `verify_audit_chain()`. Nie chroni przed właścicielem bazy (niżej) | pgTAP `audit_log` (także `safeupdate` jak w PostgREST); API: admin i klucz secret |
| Z-10 | deweloper, zewnętrzny | wyciek klucza secret lub **tokenu Tessie**. Token obsługuje wszystkie API Tessie, w tym komendy (np. `unlock`), i zapytania Tesla Fleet API przez `api.tessie.com`: **wyciek = możliwość otwarcia auta**. Dokumentacja nie opisuje tokenów tylko do odczytu [Z, do sprawdzenia] | K | moduły `server-only`, bez `NEXT_PUBLIC_`; token tylko w nagłówku, nigdy w URL i logach; `.gitignore`, reguły `deny`, blokada wypchnięcia sekretów na GitHubie; **procedura wymiany tokenu** (niżej). Klucz secret = pełne przejęcie kont przez Auth Admin API, mimo braku zapisu do ról w bazie (niżej) | test: brak nazw sekretów w kodzie dla przeglądarki |
| Z-11 | zewnętrzny, konfiguracja | cron bez sekretu; atrapa Tessie w produkcji | W | `Bearer CRON_SECRET`, odrzucenie przy braku zmiennej; atrapa wyłączona przy `VERCEL_ENV=production` (konfiguracja i endpoint), na produkcji `TESSIE_MODE` puste | unit (`tests/unit/tessie/cron-and-config.test.ts`, `mock-api.test.ts`), e2e |
| Z-12 | pracownik, operator kart | formuła w polu tekstowym (cel rezerwacji, imię z Google, stacja z pliku operatora) trafia do eksportu CSV | Ś | eksport wyłącznie przez `lib/csv/export`: apostrof przed tekstem zaczynającym się od `= + - @`, tabulatora, CR, LF (także po spacjach i w pełnej szerokości), nagłówki też; liczby i daty formatujemy sami, bez apostrofu; eksport tylko dla admina i księgowości, sesją (RLS) | unit `csv/export`, `reports/exports`; e2e (formuła w stacji z importu → eksport) |
| Z-13 | admin | manipulacja importem (pominięcie, podmiana, duplikaty) | Ś | import tylko przez `import_fuel_transactions()` (aktywny admin), tylko dopisuje (bez UPDATE/DELETE dla ról API, TRUNCATE zablokowany); wiersze walidowane ponownie w bazie; klucz naturalny (auto, karta, chwila, litry, kwota) blokuje duplikaty także między plikami; historia importów ze skrótem SHA-256, autorem i błędami z numerami linii (`fuel_imports`, `fuel_import_errors`), transakcje w dzienniku zmian; wiersze podejrzane importowane i oceniane regułami (R-01, R-02, R-08) | pgTAP `fuel_import`; unit parser i `fuel/import-file`; e2e (ten sam plik 2×) |
| Z-14 | system, admin | nadmiar danych z Tessie (lokalizacje) | W | lista dozwolonych pól; tabele bez kolumn na współrzędne | unit |
| Z-15 | system | dane osobowe do zewnętrznego modelu AI | Ś | podsumowanie alertu bez danych osobowych albo bez zewnętrznego modelu (§7) | unit |
| Z-16 | pracownik | XSS przez pola tekstowe | Ś | React escapuje tekst, bez `dangerouslySetInnerHTML`, CSP | unit |
| Z-17 | były pracownik | zachowuje dostęp | Ś | `is_active` w każdej polityce i w `has_role()` (ważny JWT nic nie daje); `admin_set_active()` (nie własne konto, zawsze zostaje aktywny admin); auto, którego wyłączona osoba nie zwróciła, zwraca admin przez `admin_check_in()` z powodem i licznikiem (nie własną rezerwację; D-032); zaproszenia wygasają i można je unieważnić | pgTAP `roles_invitations`, `fleet_rls`; API |
| Z-18 | admin | zmienia role i zaciera ślad; usuwa ostatniego admina | Ś | zmiany ról w dzienniku; zakaz usunięcia ostatniego admina | pgTAP |
| Z-19 | deweloper | tabela bez RLS, `SECURITY DEFINER` wołalna przez API, widok bez `security_invoker` | W | domyślne uprawnienia Supabase w `public` cofnięte (dostęp tylko jawnym GRANT); meta-testy pgTAP w CI (job `db`): RLS i polityki, zero uprawnień `anon`/PUBLIC (także kolumnowych), funkcje tylko z listy dozwolonych, `search_path = ''`, polityki z `is_active_member()` bez metadanych, Realtime i Storage | pgTAP `meta_security` (mutacja: tabela bez RLS, widok, funkcja wywracają 8 z 14) |
| Z-20 | zewnętrzny, pracownik | zalew zapytań lub rezerwacji | N | limity Supabase Auth; limity z Z-05 | — |

## Konfiguracja produkcji poza repozytorium (D-029)

Ustawienia Auth produkcji są w panelu Supabase, a nie w `supabase/config.jsonc` (tam są ustawienia lokalne:
`site_url` 127.0.0.1 i włączony e-mail do testów). `supabase config push` jest zablokowane regułą `deny`.

| Ustawienie | Wartość | Zagrożenie | Sprawdzenie |
|---|---|---|---|
| Providery | tylko Google; e-mail, telefon, anonimowe wyłączone | Z-02 (W1 z D-026) | `pnpm check:prod-auth` |
| Rejestracja | włączona; o dostępie decyduje hook | Z-02 | `pnpm check:prod-auth` |
| Hook `before_user_created` | `private.hook_before_user_created`, EXECUTE tylko `postgres` (właściciel) i `supabase_auth_admin` | Z-02 | `scripts/prod-db-checks.sql`; logowanie kontem bez zaproszenia daje odmowę |
| `private.auth_settings.allow_email_signup` | `false` (seed nigdy na produkcji) | Z-02 | `scripts/prod-db-checks.sql` |
| `site_url` | dokładnie adres aplikacji | otwarte przekierowanie (D-027 I1) | panel (`check:prod-auth` tego nie sprawdza) |
| Redirect URLs | tylko `<adres aplikacji>/auth/callback`, bez `*` | otwarte przekierowanie | panel (`check:prod-auth` tego nie sprawdza) |
| Klient Google | `fleet-guard-prod`, redirect URI tylko callback Supabase, tryb Testing | wyciek sekretu lokalnego nie otwiera produkcji | `client_id` wypisany przez `check:prod-auth` (porównanie ręczne) |
| Manual linking | wyłączone | dopięcie cudzej tożsamości do konta (Z-02) | panel |
| Klucze legacy `anon` i `service_role` | wyłączone (2026-12-13); tylko publishable i secret (D-011) | `service_role` omija RLS, a wymiana klucza secret go nie unieważnia (Z-10) | panel (API Keys → Legacy) |
| Schematy Data API | `public`, `graphql_public`; `private` odrzucany | hook i flaga dostępne przez REST (Z-19) | `check:prod-auth` (406, PGRST106) |
| RLS, Realtime, Storage | każda tabela `public` z RLS; publikacja `supabase_realtime` pusta; brak publicznych bucketów | dane poza RLS (Z-19) | `scripts/prod-db-checks.sql`; meta-testy pgTAP (lokalnie i w CI, na tych samych migracjach) |
| Wymuszanie SSL bazy | włączone (2026-12-13, D-029) | połączenie z bazą bez szyfrowania | `pnpm supabase ssl-enforcement get --project-ref <ref> --experimental` |
| Vercel | `NEXT_PUBLIC_SITE_URL` tylko Production; `SUPABASE_SECRET_KEY` od F6 (silnik reguł) tylko Production, oznaczony jako Sensitive; funkcje w `dub1` (`vercel.json`) | Z-10 | panel Vercela |
| Vercel Deployment Protection | podglądy za logowaniem Vercela (Standard Protection), potwierdzone 2026-12-13 | podgląd z niedokończonym kodem dostępny publicznie | panel Vercela |
| Ciasteczka `sb-*` | `HttpOnly`, `Secure`, `SameSite=Lax`, `Max-Age` najwyżej 14 dni (W4) | kradzież sesji przez XSS (Z-16) | `tests/unit/auth/session-cookies.test.ts`; na produkcji: nagłówki weryfikatora PKCE (curl), ciasteczka sesji w przeglądarce |

## Ryzyka szczątkowe i świadome ograniczenia (F3, D-030; F4, D-032; F5–F6; F7, D-035)

- **Właściciel bazy a dziennik (Z-09).** Rola `postgres` (SQL Editor, hasło bazy) może wyłączyć triggery
  (`session_replication_role = replica`, `ALTER TABLE ... DISABLE TRIGGER`). Łańcuch hashy wykrywa wtedy niezręczną
  zmianę: podmianę, usunięcie lub obcięcie wpisu bez przeliczenia hashy. Hash to `sha256` bez klucza, a funkcja
  liczenia jest w bazie, więc właściciel może przepisać wpis, przeliczyć łańcuch do końca i ustawić głowę.
  Wykryje to dopiero kotwica poza bazą (np. codzienny zapis `last_id`/`last_hash` przez cron do miejsca, którego
  właściciel bazy nie zmieni). **Świadomie niewdrożona w F7** (D-035): cron codziennie tylko podtrzymuje projekt
  i synchronizuje Tessie. Do tego czasu: dostęp właściciela tylko dla jednej osoby, hasło bazy poza repo,
  `verify_audit_chain()` wykrywa zmiany bez przeliczenia łańcucha.
- **Dwie pary oczu przy alertach (Z-07).** Admin powiązany z alertem może nadać rolę admin drugiemu kontu
  (`admin_set_role`, `admin_invite` na prywatny adres) i nim zamknąć alert. Wszystko zostaje w dzienniku
  (zmiana roli, zaproszenie, zamknięcie z autorem), ale baza tego nie blokuje. Kontrola: przegląd dziennika
  przy zamknięciach alertów.
- **Klucz secret (Z-01, Z-10).** Brak zapisu `service_role` do ról, zaproszeń i dziennika chroni tylko przed
  zapisem SQL. Z kluczem secret Auth Admin API zmienia hasło lub e-mail dowolnego konta, w tym admina, i generuje
  link logowania, czyli przejmuje konto razem z rolą. Konto utworzone tym API nie dostaje roli z zaproszenia,
  bo przyjęcie konta powtarza warunki hooka (Google z `email_verified`), ale przejęcie istniejącego konta jest
  możliwe. Ochrona: klucz tylko na serwerze, procedura wymiany jak dla tokenu Tessie.
- **Konto bez członkostwa.** Konto, które hook przepuścił, ale przy utworzeniu nie spełniło warunków (np. zaproszenie
  unieważnione w tej samej chwili), zostaje w `auth.users` bez profilu, czyli bez dostępu. `admin_invite` odrzuca
  adres z kontem, a `admin_set_role` wymaga profilu. Naprawa: właściciel bazy usuwa konto (Supabase Dashboard,
  Authentication), admin zaprasza adres ponownie, osoba loguje się jeszcze raz.
- **Domeny (`allowed_domains`)** zmienia tylko właściciel bazy (SQL), a zmiany są w dzienniku; w aplikacji admin je
  tylko widzi (README, „Zmiany względem analizy”).
- **Licznik a cudze odczyty (I1, Z-03).** Kody FG021/FG022 przy wydaniu pozwalają kilkoma próbami przybliżyć
  ostatni odczyt poprzedniej osoby (odrzucona próba się wycofuje). Wpływ mały: kierowca i tak widzi licznik w aucie,
  a aplikacja pokazuje stałe komunikaty bez liczb. Próby zostają w logach serwera (kod błędu).
- **Unieważnienie odczytu sąsiadującego z własnym przejazdem (I2, Z-04).** Admin nie unieważni własnego odczytu,
  ale może unieważnić odczyt wydania następnej osoby po swoim przejeździe; R-04 pomija wtedy parę użyć („brak
  danych”), więc luka po jego przejeździe znika z alertów. Ślad zostaje w dzienniku (kto, kiedy, powód).
  Do rozważenia: zakaz unieważniania odczytów użyć sąsiadujących z własnym użyciem tego auta albo alert
  „brak danych licznika” zamiast pominięcia pary (nie wdrożone w F6).
- **Przypisanie zdarzeń po spóźnionym zwrocie (I3, wdrożone w F6).** Spóźniony zwrot nie wydłuża okresu rezerwacji
  (mógłby nachodzić na następną). Pokrycie zdarzenia to okres ±30 min albo rzeczywisty przedział wydanie–zwrot
  z `vehicle_usages` (auto niezwrócone: bez końca), zawsze z `period_set_at` wcześniejszym niż zdarzenie; przy kilku
  kandydatach wygrywa rezerwacja z wydanym autem (`private.covering_reservation`, `lib/rules/coverage.ts`).
  **Zamknięte w D-034 (przegląd F5–F6, W-1; R-09 i pokrycie do następnej rezerwacji). Opis problemu:** auto niezwrócone w systemie pokrywa zdarzenia bez końca, więc przejazd,
  ładowanie albo tankowanie w czasie spóźnionego zwrotu nie daje R-02, R-06 ani R-07, a reguły „zwrot po czasie”
  nie ma. Także `admin_check_in` za kogoś, kto zapomniał o zwrocie, przypisuje mu zdarzenia do chwili zwrotu przez
  admina. Propozycje: R-09 „zwrot po czasie” (alert przy zwrocie > 30 min po końcu okresu, zawsze przy zwrocie
  przez admina, z danymi z tego czasu) i ograniczenie pokrycia przedziałem użycia do początku następnej rezerwacji.
- **Klucz secret w aplikacji (F6, Z-10).** Silnik reguł używa klucza secret (`lib/supabase/admin.ts`, moduł
  `server-only`), bo reguły widzą dane wszystkich, a alertów nie może zapisać sesja użytkownika (Z-07). W bazie
  `service_role` ma tylko SELECT na kolumny potrzebne regułom (bez celu rezerwacji, podpisu z paragonu, autorów
  wpisów, profili) i EXECUTE tylko na `record_alerts()`; meta-test pilnuje listy funkcji z rolą. Wyciek klucza
  nadal oznacza przejęcie kont przez Auth Admin API (wyżej) i pozwala dopisać fałszywe alerty (bez usuwania
  i zamykania); ślad w dzienniku z rolą `service_role`.
- **Alert R-01 i R-03 a późniejsze dane (F6).** Klucz deduplikacji to auto, miesiąc i ostatnia transakcja. Nowa
  transakcja w miesiącu tworzy nowy alert z pełniejszym bilansem (poprzedni zostaje do zamknięcia). Zmiana bez nowej
  transakcji (np. unieważniony odczyt, nowy odczyt po ostatnim tankowaniu, ZAŁ-4) nie aktualizuje istniejącego
  alertu; wyjaśnienie alertu podaje założenia, a admin sprawdza dane źródłowe przy zamknięciu.
- **Do rozważenia po przeglądzie F5–F6:** fakty silnika na brzegu zakresu (użycie wydane przed zakresem i zwrócone
  w nim, D-1); znaki kierunku tekstu i sterujące w stacji i podpisie zapisanych z pominięciem parsera (D-3, bez XSS:
  React escapuje, CSV cytuje); pracownik widzi podpis z paragonu transakcji przypisanej do jego rezerwacji (D-5);
  pełne uruchomienie reguł przy każdym zwrocie (D-6, obciążenie). Poprawione: NaN w imporcie (Ś-1, migracja
  `f6_review_import_numbers`), ciche obcięcie eksportu do 1000 wierszy (D-2), meta-test klucza secret (D-4).
- **Import a kolejność plików.** Transakcja trafia do rezerwacji, która pokrywa ją w chwili importu. Rezerwacja
  dopisana później i tak jej nie pokryje (`period_set_at`), ale rezerwacja wydana albo zwrócona po imporcie nie
  zmienia przypisania zapisanego w `fuel_transactions.reservation_id` (wpływa tylko na to, kto widzi transakcję
  jako swoją). Reguły liczą pokrycie od nowa przy każdym uruchomieniu.
- **Dwie synchronizacje Tessie naraz (F7, przegląd L2).** Cron i „Synchronizuj teraz” uruchomione w tej samej chwili
  pobierają dane z Tessie przed blokadą; blokada (`pg_advisory_xact_lock`) szereguje tylko zapis. Uruchomienie, które
  pobrało dane wcześniej, a zapisuje później, nadpisuje nowsze wartości przejazdów starszymi (dystans, kotwica licznika,
  przypisanie do rezerwacji). Skutek przemija przy następnej synchronizacji (upsert całego okna). Do rozważenia:
  znacznik czasu pobrania w paczce i warunek `synced_at` przy upsercie. Ryzyko niskie: cron raz dziennie, przycisk ma
  tylko admin.
- **Jednostka licznika Tessie (F7, przegląd M3).** Dokumentacja nie podaje jednostki `/state`; w trybie `real`
  `TESSIE_ODOMETER_UNIT` jest obowiązkowa (bez niej synchronizacja wyłączona). Zła wartość daje odczyt ×1,6, który
  zablokuje kolejne poprawne odczyty (FG021) do czasu unieważnienia go przez admina. Procedura sprawdzenia przy
  pierwszej synchronizacji: `docs/RUNBOOK.md`, „Wdrożenie F7”.
- **Zawyżony licznik przy wydaniu (D2).** Wpis zawyżony w granicach limitu doby blokuje następną osobę (FG021);
  komunikat odsyła do admina, który unieważnia błędny odczyt, a luka trafia do R-04. Mniejszy próg liczony od
  ostatniego zwrotu [Z] do rozważenia po pierwszych tygodniach użycia.

## Procedura wymiany tokenu Tessie

**Kiedy:** (planowo [Z: co 90 dni] i przy odejściu osoby, która go znała;
natychmiast przy podejrzeniu wycieku):
1. **Podejrzenie wycieku: najpierw unieważnij stary token**, nawet kosztem przerwy w synchronizacji,
   bo token otwiera auto. Wymiana planowa: najpierw nowy token, potem unieważnienie starego.
2. Wygeneruj nowy token w panelu Tessie (`dash.tessie.com/settings/api`). Sposób unieważnienia starego tokenu
   nie jest opisany w dokumentacji [Z, do sprawdzenia w panelu; w razie braku: kontakt z Tessie].
3. Podmień `TESSIE_API_TOKEN` w zmiennych Vercel (Production) i wdróż ponownie; token nigdy nie trafia do repo.
4. Uruchom „Synchronizuj teraz” i sprawdź wpis w `sync_runs`.
5. Przy wycieku dodatkowo: sprawdź, czy auto jest zamknięte, i przejrzyj zdarzenia w aplikacji Tesla; ustal
   okres ekspozycji; sprawdź logi Vercel (czy token nie był logowany); notatka w `docs/incydenty/`.
