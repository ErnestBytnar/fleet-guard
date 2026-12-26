# SECURITY.md: Fleet Guard

Wersja końcowa (F8). Model zagrożeń powstał w analizie (skrócona wersja: 12 zagrożeń K i W w `docs/analiza.md` §5)
i był uzupełniany po przeglądzie bezpieczeństwa każdej fazy (F3–F8). Zasada: **granicą bezpieczeństwa jest Postgres**
(RLS, constrainty, triggery, uprawnienia, funkcje z kontrolą roli); aplikacja Next.js to wygoda i walidacja wejścia.

Spis: [Model zagrożeń](#model-zagrożeń) · [Co zabezpieczyłem](#co-zabezpieczyłem) ·
[Co świadomie pominąłem i dlaczego](#co-świadomie-pominąłem-i-dlaczego) ·
[Konfiguracja produkcji](#konfiguracja-produkcji-poza-repozytorium-d-029) ·
[Ryzyka szczątkowe](#ryzyka-szczątkowe-i-świadome-ograniczenia-f3-d-030-f4-d-032-f5f6-f7-d-035-f8) ·
[Wymiana tokenu Tessie](#procedura-wymiany-tokenu-tessie)

## Model zagrożeń

Priorytet: **K** łamie wymaganie bezpieczeństwa z zadania albo otwiera wszystkie dane; **W** fałszuje dowody
albo ujawnia dane osobowe; **Ś** ograniczony skutek lub trudny atak; **N** uciążliwość.
Progi oznaczone [Z] ustalone w F4 (D-031): tolerancja wstecz 15 min, rezerwacja 15 min–14 dni lokalnych, najwyżej 5 aktywnych rezerwacji na osobę, licznik najwyżej 1000 km na rozpoczętą dobę.

| ID | Aktor | Zagrożenie | Pr. | Zabezpieczenie | Test |
|---|---|---|---|---|---|
| Z-01 | pracownik | nadaje sobie rolę (UPDATE/INSERT w `user_roles`, RPC, `user_metadata`, zaproszenie, zmiana e-maila) | K | role tylko w `user_roles`, bez uprawnień zapisu dla ról API (także `service_role`); zmiana wyłącznie przez `public.admin_set_role()` (aktywny admin, nie własna rola, zawsze zostaje aktywny admin, D-017); zaproszenia tylko przez `admin_invite()` (ekran `/uzytkownicy` tylko woła te funkcje); rola i członkostwo nadawane raz przy utworzeniu konta, związane z `user_id`, nie z e-mailem (W2), i tylko gdy konto spełnia warunki hooka; roli nie czytamy z `user_metadata` (meta-test polityk). Ryzyko szczątkowe: klucz secret przejmie konto przez Auth Admin API (niżej) | pgTAP `roles_invitations`; API `permissions.test.ts`: UPDATE, upsert, RPC, `user_metadata`, zaproszenie, PATCH profilu, zmiana e-maila |
| Z-02 | zewnętrzny | logowanie kontem spoza firmy | K | tylko Google z `email_verified = true` (D-028); hook `before_user_created` domyślnie odrzuca; `allowed_domains` lub `invitations`; bez `hd` w adresie logowania (D-027 A). Ryzyko szczątkowe: zwykłe konto Google założone na adres firmowy (np. były pracownik, wspólna skrzynka) ma `email_verified = true` i przechodzi ścieżkę domenową; warunek na claim `hd` (Workspace) dodamy po poznaniu domeny, do tego czasu łagodzi je `is_active` (F3) | pgTAP hooka: domena, zaproszenie, obca, brak e-maila, `email_verified` (false, brak, zły typ, złe miejsce); API `pnpm test:api` (obca 403, dozwolona 200); produkcja `pnpm check:prod-auth` + logowanie kontem bez zaproszenia (D-029) |
| Z-03 | pracownik | odczyt cudzych liczników i paliwa | W | RLS: rezerwacje, użycia, liczniki, paliwo, przejazdy i ładowania tylko własne (przez rezerwację); zajętość przez funkcję `vehicle_availability()` (`SECURITY DEFINER`, zwraca tylko auto i okres, najwyżej 62 dni) | pgTAP `fleet_rls`; API: filtr po cudzym `id` i `user_id`, liczniki, paliwo, zajętość bez osoby |
| Z-04 | pracownik | fałszywy licznik (cofnięcie, absurdalny przyrost, przepisanie poprzedniego) | W | odczyty tylko przez `check_out()`/`check_in()` (rola bez INSERT na tabeli); trigger z blokadą auta: odczyt nie niższy niż wcześniejsze i nie wyższy niż późniejsze, przyrost najwyżej 1000 km na rozpoczętą dobę [Z], bez odczytów z przyszłości; odczyt niezmienny (także dla właściciela bazy), błędny unieważnia admin z powodem, nie własny (`void_odometer_reading()`); Tesla: łańcuch tylko z API, wpis ręczny to deklaracja do porównania (R-05); R-04 (luka między użyciami). Komunikat o cofnięciu nie podaje cudzego stanu licznika (Z-03); odczyt wyższy niż późniejszy ma osobny kod (FG025, D-032) | pgTAP `reservations_usage`; API `reservations.test.ts` (cofnięcie, 999 999, bezpośredni zapis, unieważnienie); unit R-04 |
| Z-05 | pracownik | blokowanie floty rezerwacjami | Ś | `EXCLUDE` na nakładanie; trigger dla każdej roli poza właścicielem bazy (lista wyjątków, nie lista kontrolowanych: nowa rola z prawem zapisu, np. `service_role`, jest kontrolowana; D-032): długość 15 min–14 dni lokalnych [Z], najwyżej 5 aktywnych rezerwacji [Z] (blokada doradcza na osobę przeciw wyścigowi); admin bez progów (korekty, serwis; w dzienniku); anulowanie rozpoczętej, nieodebranej rezerwacji zwalnia auto, skracając ją do teraz (D-039: status zostaje `booked`, miniony czas widzą reguły) | pgTAP `reservations_usage`, `reservations_past_protection`; API |
| Z-06 | pracownik | rezerwacja dopisana lub zmieniona po fakcie, by „przykryć” przejazd | W | brak rezerwacji wstecz [Z: tolerancja 15 min] (trigger dla zapisów pracownika przez API, przed polityką); `created_at` i `period_set_at` nadaje baza; skrócenie okresu (wcześniejszy zwrot) nie zmienia `period_set_at`, bo niczego nowego nie pokrywa; statusy wydania i zwrotu ustawiają tylko funkcje (także admin nie ustawi `returned` bez zwrotu); pracownik nie przesuwa rezerwacji na okres, który już się zaczął; **rezerwacja pokrywa zdarzenie tylko, gdy `period_set_at` jest wcześniejsze niż zdarzenie, bez tolerancji** (chwila ostatniego ustawienia okresu, także przy korekcie admina; tolerancja ±30 min dotyczy wyłącznie krawędzi okresu, więc rezerwacja dopisana 20 min po tankowaniu w tolerancji wstecz go nie pokrywa; `lib/rules/coverage.ts`, D-032; R-02, R-06, R-07); wydanie przed początkiem nie wchodzi w cudzą nieodebraną rezerwację (FG018), więc zdarzenia z tych minut nie przypiszą się innej osobie; **przeszłości rezerwacji nie zmienia żadna rola API (D-039, audyt A-01)**: zakończonej nikt nie anuluje ani nie skraca (FG012, FG006, także admin), rozpoczętej (od 30 min przed początkiem, D-040) nie anuluje się przez REST (FG007), a jej okres można tylko skracać (FG008, D-041); anulowanie przez funkcję ją zwalnia (`released_at`, bez odbioru, FG019), więc nikt nie usunie swojej rezerwacji z danych reguł i nie przesunie alertu na sąsiadów; cudzą rozpoczętą albo zakończoną rezerwację admin poprawia tylko `admin_amend_reservation()` z komentarzem (w dzienniku), własnej ani utworzonej przez siebie nie; zmiany w dzienniku | pgTAP `fleet_rls`, `reservations_usage`, `reservations_review_fixes`, `reservations_past_protection`, `reservations_past_protection_d040`, `reservations_release_d041`; API `past-reservations` (atak z audytu A-01); API (przesunięcie w przeszłość, `created_at`, `period_set_at` przy skróceniu i wydłużeniu, rezerwacja wstecz, status, wydanie przed początkiem); unit `coverage` (10.11 07:50, rezerwacja dopisana po fakcie); golden (F6) |
| Z-07 | admin | zamyka alert bez uzasadnienia albo we własnej sprawie | W | zamknięcie tylko przez `close_alert()`: komentarz 10–2000 znaków (`CHECK`); **admin nie zamyka alertu, w którym jest osobą powiązaną** (zasada dwóch par oczu, w firmie co najmniej 2 adminów); autor rezerwacji utworzonej dla innej osoby jest osobą powiązaną (D-036); admin nie usunie się z alertu, anulując albo skracając własną przeszłą rezerwację (D-039); alertów nie da się usunąć; księgowość widzi zamknięte alerty z komentarzem. Ryzyka szczątkowe: drugie konto admina, alert bez osoby powiązanej (niżej) | pgTAP `fleet_rls`; API (`rules-engine`: autor rezerwacji w faktach i w osobach powiązanych); unit `rules/people`, R-04, R-09 |
| Z-08 | pracownik, księgowość | wgląd w alerty o innych (stygmatyzacja) | W | alerty widzi tylko admin i księgowość; pracownik widzi tylko alerty, w których jest powiązany, przez `my_alerts()` z maskowaniem (bez danych źródłowych i nazwisk innych osób, D-054; wcześniej nie widział żadnych) | API, pgTAP |
| Z-09 | admin, klucz secret | edycja lub usunięcie dziennika zmian | K | wpisy dopisuje tylko trigger; role API (także `service_role`) bez INSERT/UPDATE/DELETE/TRUNCATE, odczyt tylko admin; triggery blokują UPDATE/DELETE/TRUNCATE także właścicielowi bazy; TRUNCATE tabel audytowanych zablokowany (omijałby dziennik); łańcuch hashy z głową w `private.audit_chain_head`, `verify_audit_chain()`. Nie chroni przed właścicielem bazy (niżej) | pgTAP `audit_log` (także `safeupdate` jak w PostgREST); API: admin i klucz secret |
| Z-10 | deweloper, zewnętrzny | wyciek klucza secret lub **tokenu Tessie**. Token obsługuje wszystkie API Tessie, w tym komendy (np. `unlock`), i zapytania Tesla Fleet API przez `api.tessie.com`: **wyciek = możliwość otwarcia auta**. Dokumentacja nie opisuje tokenów tylko do odczytu [Z, do sprawdzenia] | K | moduły `server-only`, bez `NEXT_PUBLIC_`; token tylko w nagłówku, nigdy w URL i logach; `.gitignore`, reguły `deny`, blokada wypchnięcia sekretów na GitHubie; **procedura wymiany tokenu** (niżej). Klucz secret = pełne przejęcie kont przez Auth Admin API, mimo braku zapisu do ról w bazie (niżej) | unit `security/secrets-server-only` (sekret tylko w module `server-only` albo route handlerze, bez `NEXT_PUBLIC_`, mutacja wywraca test); skan historii gitleaks czysty (F8) |
| Z-11 | zewnętrzny, konfiguracja | cron bez sekretu; atrapa Tessie w produkcji | W | `Bearer CRON_SECRET`, odrzucenie przy braku zmiennej; atrapa wyłączona przy `VERCEL_ENV=production` (konfiguracja i endpoint), na produkcji `TESSIE_MODE` puste | unit (`tests/unit/tessie/cron-and-config.test.ts`, `mock-api.test.ts`), e2e |
| Z-12 | pracownik, operator kart | formuła w polu tekstowym (cel rezerwacji, imię z Google, stacja z pliku operatora) trafia do eksportu CSV | Ś | eksport wyłącznie przez `lib/csv/export`: apostrof przed tekstem zaczynającym się od `= + - @`, tabulatora, CR, LF (także po spacjach i w pełnej szerokości), nagłówki też; liczby i daty formatujemy sami, bez apostrofu; eksport tylko dla admina i księgowości, sesją (RLS) | unit `csv/export`, `reports/exports`; e2e (formuła w stacji z importu → eksport) |
| Z-13 | admin | manipulacja importem (pominięcie, podmiana, duplikaty) | Ś | import tylko przez `import_fuel_transactions()` (aktywny admin), tylko dopisuje (bez UPDATE/DELETE dla ról API, TRUNCATE zablokowany); wiersze walidowane ponownie w bazie; klucz naturalny (auto, karta, chwila, litry, kwota) blokuje duplikaty także między plikami; historia importów ze skrótem SHA-256, autorem i błędami z numerami linii (`fuel_imports`, `fuel_import_errors`), transakcje w dzienniku zmian; wiersze podejrzane importowane i oceniane regułami (R-01, R-02, R-08) | pgTAP `fuel_import`; unit parser i `fuel/import-file`; e2e (ten sam plik 2×) |
| Z-14 | system, admin | nadmiar danych z Tessie (lokalizacje) | W | lista dozwolonych pól; tabele bez kolumn na współrzędne; współrzędne ładowania tylko do rozpoznania ładowarki firmowej, nie są zapisywane | unit `tessie/map`, `tessie/sync`; pgTAP `tessie_sync` (brak kolumn na miejsce) |
| Z-15 | system | dane osobowe do zewnętrznego modelu AI | Ś | **nie dotyczy:** podsumowania alertu przez AI świadomie nie zbudowaliśmy (D-018, analiza §7); aplikacja nie łączy się z żadnym modelem | – |
| Z-16 | pracownik, operator kart | XSS przez pola tekstowe (cel, imię z Google, stacja i podpis z pliku) | Ś | React escapuje tekst; w kodzie nie ma `dangerouslySetInnerHTML`; ciasteczka sesji `HttpOnly`; dane z bazy walidowane schematem; nagłówki: CSP `frame-ancestors 'none'; frame-src https://www.openstreetmap.org; base-uri 'self'; object-src 'none'` (ramka tylko z mapą OSM, D-042), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` (D-036). CSP bez `script-src` z nonce (niżej, „Co świadomie pominąłem”) | unit `security/headers`; e2e (nagłówki na odpowiedzi serwera); `session-cookies` (atrybuty ciasteczek); brak osobnego testu XSS (escapowanie Reacta) |
| Z-17 | były pracownik | zachowuje dostęp | Ś | `is_active` w każdej polityce i w `has_role()` (ważny JWT nic nie daje); `admin_set_active()` (ekran `/uzytkownicy`; nie własne konto, zawsze zostaje aktywny admin); auto, którego wyłączona osoba nie zwróciła, zwraca admin przez `admin_check_in()` z powodem i licznikiem (nie własną rezerwację; D-032); zaproszenia wygasają i można je unieważnić | pgTAP `roles_invitations`, `fleet_rls`; API; e2e (wyłączone konto: „Brak dostępu” przy ważnej sesji) |
| Z-18 | admin | zmienia role i zaciera ślad; usuwa ostatniego admina; odcina konto właściciela | Ś | zmiany ról w dzienniku; zakaz usunięcia ostatniego admina; konta startowego (wykorzystane zaproszenie `bootstrap`) nie zmienia ani nie wyłącza żaden admin, tylko właściciel bazy (D-036) | pgTAP `roles_invitations`, `bootstrap_admin_protection` |
| Z-19 | deweloper | tabela bez RLS, `SECURITY DEFINER` wołalna przez API, widok bez `security_invoker` | W | domyślne uprawnienia Supabase w `public` cofnięte (dostęp tylko jawnym GRANT); meta-testy pgTAP w CI (job `db`): RLS i polityki, zero uprawnień `anon`/PUBLIC (także kolumnowych), funkcje tylko z listy dozwolonych, `search_path = ''`, polityki z `is_active_member()` bez metadanych, Realtime i Storage | pgTAP `meta_security` (16 testów; mutacja w F3: tabela bez RLS, widok i funkcja wywracały część z nich) |
| Z-20 | zewnętrzny, pracownik | zalew zapytań lub rezerwacji | N | limity Supabase Auth; limity z Z-05; import do 1 MB; odpowiedź Tessie z limitem rozmiaru. Własnego limitu zapytań do API nie ma (niżej) | pgTAP (FG004) |

## Co zabezpieczyłem

Według warstw; szczegóły i testy w tabeli wyżej.

- **Dostęp:** tylko Google z potwierdzonym adresem; hook `before_user_created` domyślnie odrzuca; domena
  z `allowed_domains` albo zaproszenie z rolą (jedno otwarte na adres, wygasa, unieważnialne); członkostwo
  i rola wiązane z `user_id` raz, przy utworzeniu konta; `is_active` w każdej polityce (Z-01, Z-02, Z-17).
- **Role:** tylko `user_roles`, bez zapisu dla ról API (także `service_role`); zmiana wyłącznie
  `admin_set_role()`: aktywny admin, nie własna rola, zawsze zostaje aktywny admin; nigdy z `user_metadata`.
  Ataki: UPDATE, upsert, RPC, metadane, PATCH profilu, zmiana e-maila, zaproszenie, w testach API (Z-01, Z-18).
- **Dane:** RLS na każdej tabeli `public` (meta-test); pracownik widzi rezerwacje, użycia, liczniki, paliwo,
  przejazdy i ładowania tylko swoje, zajętość przez funkcję zwracającą auto i okres; alerty tylko admin
  i księgowość; domyślne uprawnienia Supabase w `public` cofnięte; funkcje w `public` tylko z listy meta-testu,
  pomocnicze w `private` (Z-03, Z-08, Z-19).
- **Niezmienniki:** zakaz nakładania rezerwacji (`EXCLUDE`), progi długości i liczby rezerwacji, brak rezerwacji
  wstecz, przeszłość rezerwacji niezmienna dla ról API (D-039), statusy tylko przez funkcje, licznik monotoniczny z limitem doby i bez odczytów z przyszłości, odczyt
  niezmienny (unieważnia admin z powodem), Tesla: licznik tylko z API (Z-04, Z-05, Z-06).
- **Dziennik:** tylko trigger dopisuje; brak zapisu dla ról API; UPDATE/DELETE/TRUNCATE blokowane triggerami także
  dla właściciela bazy; łańcuch hashy i `verify_audit_chain()`; obejmuje rezerwacje, użycia, liczniki, role,
  profile, zaproszenia, domeny, auta, karty, ceny aut (D-049), cele, kody QR (bez skrótu tokenu, D-046), importy,
  transakcje i alerty (Z-09).
- **Poprawki po przeglądzie etapu 2 (D-061):** skrót eksportu PDF zapisuje tylko serwer
  (`public.complete_case_export`, service_role), więc admin nie „uwiarygodni” podrobionego pliku; admin powiązany
  z alertem nie oznacza wyjaśnień; potwierdzenie przy zamknięciu dotyczy pokazanej wersji wyjaśnień; tytuł zamkniętej
  sprawy bez zmian; funkcje serwera sprawdzają rolę z tokenu.
- **Retencja (D-060):** nieodwracalny zapis tylko przez `public.run_retention()` z EXECUTE dla service_role (nocny
  cron) i tylko przy `enabled = true`; admin zmienia ustawienia funkcją z komentarzem (13–120 miesięcy, dziennik),
  widzi podgląd, ale nie uruchamia zapisu. Wiersze w dowodach otwartych alertów i otwartych spraw są pomijane.
  Wpis dziennika przy retencji bez starych wartości (tylko nazwy kolumn). Ograniczenia: dawne wpisy dziennika
  i kopie zapasowe Supabase dalej zawierają dane sprzed pseudonimizacji; rezerwacje i wydania aut zostają
  z osobą.
- **Rejestr uruchomień reguł (D-059):** `rule_runs` zapisuje wyłącznie `public.record_rule_run()` z EXECUTE dla
  service_role (bez bezpośredniego INSERT, także kluczem secret); kod błędu walidowany wzorcem (bez treści i danych
  osobowych); czyta admin; bez edycji, usuwania i TRUNCATE.
- **Moje dane (D-056):** `public.export_my_data()` bez parametru osoby (dane po `auth.uid()`), inne osoby jako
  „ja” / „inna osoba”, alerty bez opisu i dowodów; limit 3 na godzinę (FG034, blokada doradcza), każdy eksport
  w `data_exports` i dzienniku zmian; klucz secret bez dostępu. Pobranie przez POST z kontrolą Origin, `no-store`.
- **Teczki spraw (D-055):** tabele spraw tylko dla admina (RLS, granty kolumnowe; autor, numer i czas eksportu
  z bazy; skrót SHA-256 zapisuje raz autor eksportu; notatki i eksporty bez edycji i usuwania; klucz secret bez
  dostępu; dziennik zmian). PDF z danymi osobowymi: generowany sesją admina, wydawany dopiero po zapisie skrótu,
  `attachment` + `no-store` + `nosniff`, niezapisywany. Eksport przez POST z kontrolą Origin względem Host.
  Weryfikacja liczy skrót wgranego pliku (do 3,5 MB) i go nie zapisuje.
- **Wyjaśnienia (D-054):** pracownik nie czyta `alerts` ani `alert_people`; swoje alerty widzi przez
  `public.my_alerts()` (SECURITY DEFINER, maskowanie: bez dowodów, opisu i nazwisk, inne osoby jako liczba).
  `alert_explanations`: RLS (autor przy otwartym alercie, w którym jest powiązany; odczyt autor i admin, księgowość
  nie), granty kolumnowe (pracownik zmienia tylko treść), bez DELETE i bez dostępu klucza secret, dziennik zmian.
  Zamknięcie alertu z nieprzeczytanym wyjaśnieniem bez potwierdzenia odrzuca baza (FG033), także starą sygnaturą.
- **Oś czasu auta (D-053):** zapytania sesją użytkownika (RLS); dziennik zmian tylko dla admina i bez treści
  wierszy (tabela, operacja, autor, czas).
- **Wersje reguł (D-051):** `rule_versions` niezmienne (UPDATE, DELETE i TRUNCATE odrzucane triggerem także dla
  właściciela bazy), w dzienniku; czyta admin, księgowość i silnik; progi alertu kopiuje baza, nie aplikacja.
  Nową wersję zapisuje tylko `save_rule_version()` (aktywny admin, komentarz, klucze progów jak wersja 1); podgląd
  „co jeśli” czyta fakty kluczem secret po kontroli roli admina w stronie i niczego nie zapisuje (D-052).
- **Alerty:** zamknięcie tylko z komentarzem 10–2000 znaków, nie przez osobę powiązaną (także autora cudzej
  rezerwacji), bez usuwania; zapis alertów tylko kluczem secret przez `record_alerts()` (Z-07).
- **Konto właściciela:** konto startowe chronione przed zmianą roli i wyłączeniem przez innych adminów (Z-18).
- **Wejście i wyjście:** import walidowany w aplikacji i ponownie w bazie, duplikaty blokuje klucz naturalny;
  eksport CSV z neutralizacją formuł; każde wejście Server Action i route handlera przez zod; komunikaty bez
  szczegółów technicznych i bez cudzych danych (Z-12, Z-13).
- **Sekrety i Tessie:** klucz secret, token Tessie i `CRON_SECRET` tylko w modułach `server-only`; token tylko
  w nagłówku; cron odrzuca żądania bez sekretu; atrapa wyłączona na produkcji; allowlista pól bez lokalizacji
  (Z-10, Z-11, Z-14).
- **Logowanie:** PKCE, powrót tylko na `NEXT_PUBLIC_SITE_URL` (bez otwartego przekierowania), ciasteczka
  `HttpOnly`, `Secure`, `SameSite=Lax`, najwyżej 14 dni; `getClaims()` zamiast `getSession()`. Powrót na stronę
  sprzed logowania (D-046): ścieżkę ustawia proxy w nagłówku żądania (nadpisuje nagłówek od klienta), a `next`
  przechodzi przez `safeNextPath` (tylko ścieżka względna w aplikacji).
- **Zmiany cudzych rezerwacji (D-048):** tylko funkcje bazy z kontrolą roli i stanu; przyszłą admin przenosi albo
  anuluje, rozpoczętą tylko skraca; zawsze powód w rezerwacji i w dzienniku, widoczny dla osoby.
- **Zdjęcia aut (S-1, S-10):** bez EXIF (GPS, czas, model telefonu), XMP, komentarzy i Content Credentials, także
  między skanami JPEG; dane za końcem obrazu (wideo Motion Photo, drugie obrazy MPF) odcięte przed zapisem w buckecie; Storage:
  pracownik czyta przez podpisany URL, wgrywa, nadpisuje i usuwa tylko admin (test API `storage.test.ts`).
- **Lista celów (D-047):** ukrywa i poprawia admin, limit 5 nowych na dobę na osobę, bez znaków formatujących
  Unicode, odczyt bez daty dodania; licznik użyć rośnie przy odbiorze auta, więc pętla zapisz–anuluj nie wypycha
  celu na górę (S-12). Ślad szczątkowy: próba dodania nazwy ukrytego celu kończy się „już istnieje” (23505), więc
  pracownik może się dowiedzieć, że taki ukryty cel jest (bez autora i daty; S-17, do decyzji).
- **Nagłówki:** zakaz osadzania w ramce (CSP `frame-ancestors 'none'`, `X-Frame-Options: DENY`), `nosniff`,
  `Referrer-Policy`, `Permissions-Policy` na każdej ścieżce (`next.config.ts`, Z-16).
- **Proces:** testy pgTAP, API i e2e prób obejścia; meta-testy konfiguracji w CI przy każdym pushu; przegląd
  `security-reviewer` po każdej fazie; najpierw czerwony test przy zmianie uprawnień albo reguły.

## Co świadomie pominąłem i dlaczego

| Pominięte | Dlaczego | Skutek i łagodzenie |
|---|---|---|
| Kotwica łańcucha dziennika poza bazą | wymaga miejsca, którego właściciel bazy nie zmieni (np. osobne konto, WORM); w MVP jedna osoba ma dostęp właściciela | właściciel bazy może przepisać dziennik z przeliczeniem hashy; `verify_audit_chain()` wykrywa zmianę bez przeliczenia (niżej) |
| CSP `script-src` z nonce i `form-action` | nonce wymaga zmian w renderowaniu; `form-action` zablokowałby logowanie bez JS (POST z przekierowaniem do Supabase i Google) | XSS łagodzi escapowanie Reacta i brak `dangerouslySetInnerHTML`; ramki blokuje `frame-ancestors 'none'` (D-036) |
| Własny limit zapytań do API (rate limiting) | Supabase Auth ma swoje limity; limit na użytkownika dla zapytań REST wymaga dodatkowej warstwy (proxy albo funkcja pośrednia), poza zakresem MVP | zalew zapytań ogranicza plan Supabase; rezerwacje ogranicza Z-05 |
| Warunek na claim `hd` (Workspace) w hooku | firma nie podała jeszcze domeny | zwykłe konto Google na adres firmowy przejdzie ścieżkę domenową (Z-02); łagodzi `is_active` |
| Zarządzanie domenami w aplikacji | domena to konfiguracja wdrożenia; każda funkcja w API to powierzchnia ataku (D-030) | zmienia ją właściciel bazy SQL-em; zmiany w dzienniku |
| Podsumowanie alertu przez AI, statystyki spalania „na osobę” | dane osobowe do zewnętrznego modelu; profilowanie pracowników (D-018, analiza §7) | wyjaśnienie alertu to tekst z danymi źródłowymi; alert dotyczy auta i okresu. Wyjątek D-044: raport kosztów osoba × auto (km × norma auta × cena; admin i księgowość), bez spalania osoby i bez rankingu |
| ~~Historia cen paliwa i energii (D-044)~~ wdrożona w D-049 | — | cena wpisana wstecz zmienia minione raporty (świadomie, w dzienniku zmian) |
| Komendy do Tesli, lokalizacje aut i przejazdów | token z pełną kontrolą auta; RODO (analiza §7, „Tesla: dane i dostęp”) | aplikacja tylko czyta; współrzędne odrzucane przy mapowaniu. Wyjątek D-042: stałe miejsce postoju auta (parking firmy, ustawia admin) na mapie OpenStreetMap w formularzu rezerwacji; to nie położenie auta, a przeglądarka pracownika pobiera mapę z OSM (adres IP) |
| Token kodu QR poza ścieżką URL (D-043) | link z kodu QR musi otwierać się aparatem telefonu, więc token jest w ścieżce `/wydanie/<token>` | token trafia do historii przeglądarki i logów serwera (a przy powrocie po logowaniu także do parametru `next`); łagodzi: jednorazowy, ważny 15 minut od pokazania i tylko w oknie odbioru (D-046), nowy unieważnia poprzedni, w bazie tylko skrót SHA-256, wydaje tylko admin (`check_out_by_token`) i tylko osobie, która nadal może jeździć, strona z `no-referrer`. Naklejka QR na aucie (D-050) nie ma tokenu: samo id auta, działa po zalogowaniu |
| Token Tessie tylko do odczytu | dokumentacja Tessie nie opisuje takich tokenów [Z] | procedura wymiany tokenu (niżej) |
| Dziennik zmian dla przejazdów i ładowań Tesli | to kopia danych z auta, którą można pobrać ponownie z Tessie; zapisuje ją tylko klucz secret (D-036) | nadpisanie kluczem secret nie zostawia śladu w dzienniku (ryzyka szczątkowe, „Klucz secret w aplikacji”) |
| MFA dla administratora w aplikacji (audyt A-02, ASVS 4.3.1) | logowanie wyłącznie przez Google; drugi składnik wymusza polityka Google Workspace firmy (weryfikacja dwuetapowa dla domeny), więc TOTP w Supabase byłby drugim, osobnym MFA i dodatkowym ekranem; aplikacja nie widzi, jak Google uwierzytelnił osobę | ochrona zależy od konfiguracji Workspace (do potwierdzenia przy wdrożeniu u klienta); zaproszenie na adres spoza domeny firmy (np. prywatny Gmail) nie podlega tej polityce, więc rolę admin nadajemy tylko adresom firmowym (zasada procesu, baza jej nie wymusza); możliwe później: TOTP w Supabase i warunek `aal2` w `require_admin()` |
| Blokada konta w Supabase Auth przy wyłączeniu (audyt A-04) | wyłączone konto nie widzi żadnych danych: `is_active` sprawdza każda polityka RLS i każda funkcja `public` (potwierdzone testami API ze starym i z odświeżonym JWT); blokada w Auth wymaga zapisu do schematu `auth` albo klucza secret z akcji serwera | wyłączona osoba nadal loguje się i odświeża token, ale dostaje pusty ekran „Brak dostępu”; ochrona opiera się na jednej warstwie (meta-test pilnuje `is_active_member()` w politykach, nowe funkcje `public` muszą sprawdzać rolę) |
| Wyłączenie opisu API PostgREST i podpowiedzi w błędach (audyt A-05) | opis `/rest/v1/` (OpenAPI) i podpowiedzi `GRANT …` w odpowiedziach 403 to domyślne zachowanie Supabase; ujawniają nazwy tabel i funkcji, ale nie dają dostępu (każda tabela ma RLS, każda funkcja kontrolę roli); anon widzi tylko pustą listę; repozytorium i tak opisuje schemat | ułatwiony rekonesans dla zalogowanego pracownika; do rozważenia wyłączenie OpenAPI (`openapi-mode`) po sprawdzeniu, czy Supabase pozwala to ustawić |
| Osoby z nieodebranych rezerwacji w alercie R-04 | R-04 wskazuje zwrot przed luką i wydanie po niej; zmiana tej reguły poza zakresem D-037 | jazda autem spalinowym w cudzej rezerwacji bez wydania i bez tankowania daje R-04 bez autora tej rezerwacji (ryzyka szczątkowe) |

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

## Ryzyka szczątkowe i świadome ograniczenia (F3, D-030; F4, D-032; F5–F6; F7, D-035; F8)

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
- **„Nie we własnej sprawie” dotyczy tylko osób powiązanych (Z-07, przegląd F8, ustalenie 2).** Baza zna kierowcę
  tylko z rezerwacji. Admin może utworzyć rezerwację na inną osobę (polityka „admin books for active member”, bez
  progów) i jeździć w jej okresie bez wydania w systemie. **Wdrożone (D-036):** autor rezerwacji utworzonej dla
  innej osoby jest osobą powiązaną z każdym alertem, który wskazuje tę rezerwację (R-01–R-10), więc nie zamknie go
  sam; **R-10 (D-037)** tworzy alert, gdy tankowanie, przejazd Tesli albo ładowanie poza firmą wypada w rezerwacji,
  której auta nikt nie wydał (wcześniej takie zdarzenia były „pokryte” i nie dawały żadnego alertu).
  **Zostaje:** jazda autem spalinowym w cudzej rezerwacji bez wydania i bez tankowania: wykrywa ją R-04 (luka
  licznika przy następnym wydaniu), ale osobami powiązanymi są tam osoby ze zwrotu przed luką i wydania po niej,
  nie autor nieodebranej rezerwacji; oraz alert bez osoby powiązanej (zdarzenie bez rezerwacji; R-06 wskazuje osoby
  przed i po), który może zamknąć każdy admin. Ślad: `reservations.created_by` i dziennik.
- **Admin wobec innych adminów (Z-18, przegląd F8, ustalenie 1).** **Wdrożone (D-036):** konta startowego (konto,
  które przyjęło zaproszenie `bootstrap`) nie zmienia ani nie wyłącza żaden admin (42501), tylko właściciel bazy
  SQL-em. **Zostaje:** każdy admin może zdegradować albo wyłączyć innego admina poza kontem startowym. Ślad
  w dzienniku; przywrócenie: konto startowe w `/uzytkownicy`.
- **Parametry auta a reguły (przegląd F8).** Admin może zmienić pojemność baku i normę spalania auta i w ten sposób
  złagodzić przyszłe R-01 i R-03; zapisane alerty zostają, zmiana jest w dzienniku (`vehicles`).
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
  i zamykania); ślad w dzienniku z rolą `service_role`. Od F7 klucz woła też `record_tessie_sync()`, a upsert po
  `external_id` nadpisuje czas, dystans i przypisanie istniejących przejazdów i ładowań Tesli; tabele
  `tesla_drives`, `tesla_charges` i `sync_runs` nie są w dzienniku zmian, a `tesla_drives.reservation_id` liczy się
  od nowa przy każdej synchronizacji bez śladu (przegląd F8, ustalenie 3). **Świadomie bez zmian (D-036):** dane
  z Tessie są kopią danych z auta, które można pobrać ponownie (porównanie z panelem Tessie odtwarza stan); klucz
  tylko na serwerze. Możliwe uszczelnienie: trigger audytu na tych tabelach i upsert bez zmiany czasu i dystansu.
- **Alert R-01 i R-03 a późniejsze dane (F6).** Klucz deduplikacji to auto, miesiąc i ostatnia transakcja. Nowa
  transakcja w miesiącu tworzy nowy alert z pełniejszym bilansem (poprzedni zostaje do zamknięcia). Zmiana bez nowej
  transakcji (np. unieważniony odczyt, nowy odczyt po ostatnim tankowaniu, ZAŁ-4) nie aktualizuje istniejącego
  alertu; wyjaśnienie alertu podaje założenia, a admin sprawdza dane źródłowe przy zamknięciu.
- **Do rozważenia po przeglądzie F5–F6:** fakty silnika na brzegu zakresu (użycie wydane przed zakresem i zwrócone
  w nim, D-1); pracownik widzi podpis z paragonu transakcji przypisanej do jego rezerwacji (D-5);
  pełne uruchomienie reguł przy każdym zwrocie (D-6, obciążenie). Poprawione: NaN w imporcie (Ś-1, migracja
  `f6_review_import_numbers`), ciche obcięcie eksportu do 1000 wierszy (D-2), meta-test klucza secret (D-4), znaki
  sterujące, kierunku tekstu i zerowej szerokości w stacji i podpisie oraz daty sprzed 2020 roku (D-3 i audyt A-03:
  odrzuca je parser i ponownie `import_fuel_transactions`, migracja `a03_import_hidden_chars_min_date`).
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

Znane ograniczenia po przeglądzie D-039 i A-03 (D-040), świadomie niepoprawione:

- **„Zakończ rezerwację” a tolerancja po końcu (przegląd Ś-1).** `cancel_reservation` skraca rozpoczętą rezerwację
  do chwili kliknięcia, ale pokrycie zdarzeń trwa jeszcze 30 min po nowym końcu. Gdy w tym czasie ktoś jedzie
  zwolnionym autem bez rezerwacji, R-10 wskaże osobę, która zakończyła rezerwację, zamiast R-02 z sąsiadami.
  Alert jest neutralny (osoba „powiązana”), a zamyka go admin po sprawdzeniu. Do rozważenia: tolerancja końca
  skróconej rezerwacji liczona tylko do chwili skrócenia.
- **Luki w testach (przegląd Ś-2).** D-040 dodało testy rezerwacji wstecz admina, okna −30 min, skracania przez
  funkcję admina i brzegów `now() = początek` i `now() = koniec`. Bez testu zostają m.in. pełne scenariusze reguł
  (kto trafia do osób powiązanych) po poprawce admina na bazie z danymi.
- **Klasa znaków w SQL a parser (przegląd N-1).** `import_fuel_transactions` ma ręcznie wypisaną listę znaków `Cf`
  (Unicode 15.1), parser używa `\p{Cf}` z Node. Po aktualizacji Unicode w Node listy mogą się rozjechać: parser
  odrzuci znak, który baza przyjmie, a nie odwrotnie, bo zapis idzie przez parser. Testy pgTAP sprawdzają wybrane
  znaki, bez spoza BMP (np. `U+E0001`), `FEFF`, `00AD` i C0. Do rozważenia: test generujący pełną listę z Node.
- **Stare wiersze z ukrytymi znakami (przegląd N-2).** Migracja A-03 nie zmienia istniejących
  `fuel_transactions.station` i `receipt_signature`; UI i eksport nie neutralizują znaków kierunku tekstu (eksport
  neutralizuje formuły). Jednorazowe sprawdzenie na produkcji: zapytanie z klasą `c_hidden` z migracji A-03.
- **Funkcja admina bez progów okresu (przegląd N-3).** `admin_amend_reservation` nie sprawdza długości skróconego
  okresu (15 min) ani aktywności auta i osoby. Od D-040 tylko skraca albo anuluje, więc nie tworzy nowych kolizji
  (`reservations_no_overlap`); skutek to najwyżej bardzo krótka rezerwacja w danych.
- **Rezerwacja przesunięta przez admina tuż przed teraz (D-040, wariant C).** Reguły ustalają osoby powiązane
  z alertem bez zdarzenia (R-02, R-06, R-07, R-08) z ostatniej rezerwacji przed nim i pierwszej po nim, bez względu na
  `period_set_at`; przedział użycia (wydanie–zwrot) ucina początek następnej rezerwacji, też bez względu na
  `period_set_at`. Od D-040 rezerwacji wstecz nie tworzy ani nie przesuwa nikt (FG001, tolerancja 15 min), a funkcja
  admina tylko skraca. Zostaje wąska luka, **tylko dla admina** (pracownik nie zmienia cudzych rezerwacji): admin
  może przez REST przesunąć cudzą przyszłą rezerwację na początek do 15 min przed teraz, w lukę po niedawnym zdarzeniu.
  Gdy reguły policzą alert dopiero po tym, osoba z przesuniętej rezerwacji zostaje „następną po zdarzeniu” zamiast
  admina, a jego własne pokrycie przedziałem użycia może się skończyć wcześniej. Ślad: zmiana okresu w dzienniku
  (autor, stary i nowy okres) i `period_set_at` późniejsze niż zdarzenie. Alert policzony przed przesunięciem zostaje
  z zapisanymi osobami. **Przyszła poprawka (wariant B):** reguły pomijają rezerwacje przesunięte po zdarzeniu
  (`period_set_at > created_at` i `period_set_at` ≥ chwila zdarzenia), nowo utworzone liczą jak dziś; wymaga odczytu
  `created_at` kluczem secret (migracja uprawnień) i tej samej zmiany w `private.covering_reservation`. Wariantu A
  (pomijanie każdej rezerwacji ustawionej po zdarzeniu) nie wdrożono: na danych zadania usuwał z 4 alertów osobę,
  która odebrała auto po zdarzeniu.
- **Ślad po anulowaniu tuż przed początkiem (D-040, przegląd regresji pkt 3).** Anulowanie w ostatnich 30 min przed
  początkiem zostawia rezerwację `[początek, początek + 1 s)` ze statusem `booked` i `released_at` (D-041: nie da się
  jej odebrać, ekran pokazuje „Zwolniona”). Do końca tej sekundy liczy się do limitu 5 aktywnych, a do początku
  blokuje następnej osobie wcześniejsze wydanie (FG018) i rezerwację nachodzącą na tę sekundę (kolizja). Test API
  „W2” (`tests/api/reservations.test.ts`) bierze początek z zegara klienta: gdy wyprzedza on zegar bazy, anulowanie
  trafia w okno, zostawia ślad i wydanie w tej samej sekundzie może dostać FG018 (test niestabilny w teorii, nie
  zaobserwowany).
- **Słabszy test `period_set_at` przy zmianie okresu przez admina (przegląd regresji pkt 4).** Od D-040 admin nie
  przenosi rezerwacji w przeszłość, więc w `fleet_rls` zniknęła asercja, że jego udana zmiana okresu ustawia
  `period_set_at`; test D-040 „admin przesuwa cudzą przyszłą rezerwację” też tego nie sprawdza. Zachowanie zapewnia
  ten sam trigger co dla pracownika (sprawdzany w `fleet_rls`), ale dla admina bez osobnego testu.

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
