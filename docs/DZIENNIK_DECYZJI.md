# Dziennik decyzji

> Jedno miejsce, w którym widać, **co** postanowiłem, **dlaczego** i **co odrzuciłem**.
> Zasady:
> - Nowa decyzja = nowy wpis na górze listy (najnowsze pierwsze).
> - **Nie kasuję i nie przepisuję starych wpisów.** Gdy zmieniam zdanie, dodaję nowy wpis,
>   a stary oznaczam jako `ZASTĄPIONA przez D-0xx`. Historia zmian zdania to wartość, a nie wstyd.
> - Wpis ma 5–10 linijek. Jeśli nie umiem napisać „dlaczego”, decyzja nie jest gotowa.
> - Statusy: `PROPOZYCJA` (do akceptacji), `PRZYJĘTA`, `DO DECYZJI` (czekam na informację), `ZASTĄPIONA przez D-0yy`.

## Szablon wpisu

```
### D-0xx: <krótki tytuł>
- Data: RRRR-MM-DD | Faza: <0–9> | Status: PROPOZYCJA / PRZYJĘTA / DO DECYZJI / ZASTĄPIONA przez D-0yy
- Kontekst: jaki problem rozwiązuję, co wymusiło decyzję (wymaganie, liczba, ograniczenie)
- Rozważane opcje: A) … B) … C) …
- Decyzja: wybieram …
- Dlaczego: …
- Koszt / ryzyko: co tracę, co może pójść źle
- Skąd pomysł: mój / propozycja AI przyjęta / propozycja AI zmieniona (jak)
- Ślad: commit / PR / sekcja analizy / test
```

---

## Wpisy

### D-062: Dane demo jak z codziennego użycia (IX 2026 – I 2027) i prawdziwe parametry przykładowych aut
- Data: 2026-12-27 | Faza: po etapie 2 | Status: PROPOZYCJA
- Kontekst: po danych zadania i historii IX–X grudzień i kalendarz na przyszłość były puste, a cele, stacje i kwoty
  w historii losowe (np. „Urząd w Rzeszowie” przy 190 km). Aplikacja nie wyglądała na używaną.
- Rozważane opcje: A) losowe wiersze w SQL jak w historii; B) jawny arkusz wyjazdów ułożony poza bazą i sprawdzony
  pod kątem kolizji; C) zmiana seed.sql.
- Decyzja: B, `supabase/prod-demo-live.sql` i skrypt usuwający. Corolla 1.5 Sedan (50 l; 6,0) i Fabia 1.0 TSI
  (40 l; 5,6), ceny Pb95 od dnia według średnich krajowych. 4 alerty poza zadaniem (R-04, R-08, R-09, R-10).
- Dlaczego: jawne wiersze da się przeczytać przed wgraniem; km zgadzają się z celem, a litry ze spalaniem. Listopad
  Octavii i Tesli bez zmian, więc 9 alertów z zadania zostaje takich samych. Prawdziwe dane mają pierwszeństwo.
- Koszt / ryzyko: wgranie dopisuje ok. 510 wpisów do dziennika zmian (usunięcie drugie tyle), których nie da się usunąć. Średnie ceny i normy
  WLTP są przybliżeniem; bak 50 l w Corolli 1.5 nie ma jednoznacznego źródła (katalog podaje 43 albo 50 l).
- Skąd pomysł: polecenie moje, zakres i scenariusze alertów propozycja AI
- Ślad: `supabase/prod-demo-live*.sql`, RUNBOOK „Dane demonstracyjne: aplikacja jak w codziennym użyciu”

### D-061: Poprawki po przeglądzie bezpieczeństwa etapu 2
- Data: 2026-12-26 | Faza: etap 2, koniec | Status: PRZYJĘTA
- Kontekst: `security-reviewer` na `main...etap-2`: bez krytycznych i wysokich; jedno średnie, dwa niskie, pięć
  informacyjnych. Poprawione w nowej migracji `20261226223415_etap2_review_fixes` (migracje D-051–D-060 bez zmian).
- S-1 (średnie): admin mógł przez REST zapisać do `case_exports` skrót dowolnego pliku, a weryfikacja potwierdziłaby
  podrobioną teczkę. Teraz skrót zapisuje tylko `public.complete_case_export()` (EXECUTE dla service_role, kontrola
  roli z tokenu, eksport nieukończony i tego autora); sesja traci UPDATE. Route PDF woła ją kluczem secret po
  policzeniu skrótu z wygenerowanego pliku.
- N-1: `mark_alert_explanations_seen` odrzuca admina powiązanego z alertem (jak `close_alert`, Z-07).
- N-2: potwierdzenie przy zamknięciu dotyczy wersji pokazanej na stronie: nowe warianty z `p_seen_through`
  (największe `updated_at` wyjaśnień, surowy znacznik z bazy w ukrytym polu); wyjaśnienie zmienione później daje
  FG033 i nie jest oznaczane. Stare sygnatury działają (bez wersji).
- I-1: wyjątek dziennika przy retencji tylko dla czterech tabel i ich kolumn pseudonimizowanych.
- I-3: `run_retention` i `record_rule_run` sprawdzają rolę service_role z tokenu (jak `record_alerts`).
- I-5: tytuł i opis zamkniętej sprawy bez zmian (najpierw ponowne otwarcie).
- Bez zmian: I-2 (łańcuch skrótów spójny) i I-4 (`sameOrigin` na Vercel bezpieczne): potwierdzenia recenzji.
- Skąd pomysł: ustalenia recenzji; wersja przez znacznik czasu (nie przez liczbę wyjaśnień): propozycja AI.
- Ślad: `review_fixes_etap2.test.sql` (19 testów, czerwone przed poprawką), `cases_d055.test.sql` (skrót przez
  funkcję serwera), `tests/api/cases.test.ts`, `tests/unit/alerts/explanations.test.ts`.

### D-060: Retencja danych przez pseudonimizację (na produkcji wyłączona)
- Data: 2026-12-26 | Faza: etap 2, funkcja 7 polecenia (w planie dziesiąta) | Status: PRZYJĘTA (włączenie na produkcji: decyzja właściciela)
- Kontekst: analiza (Prywatność) mówi „przechowywanie do zamknięcia sprawy i roszczeń”, a aplikacja trzymała wszystko
  bez końca. Usuwanie wierszy zmieniłoby raporty kosztów i zniszczyło dowody, więc pseudonimizacja, nie kasowanie.
- Decyzja: `public.retention_settings` (jeden wiersz: domyślnie wyłączona, 24 miesiące, 13–120; zmienia admin przez
  `public.set_retention()` z komentarzem, dziennik). `private.apply_retention(dry_run, now, months)` dla danych
  starszych niż okres: transakcje (stacja „—”, podpis paragonu i rezerwacja usunięte), przejazdy i ładowania Tesli
  (rezerwacja usunięta, czasy do początku dnia), odczyty licznika (autor usunięty). Kwoty, litry, km, energia, auto
  i dzień zostają. Wiersz wskazany w dowodach otwartego alertu albo alertu w otwartej sprawie jest pomijany.
  Podgląd `public.retention_preview()` (admin, tryb próbny, liczby według tabel i miesięcy). Zapis tylko
  `public.run_retention()` z EXECUTE dla service_role, w nocnym cronie (Vercel Hobby: raz na dobę), wynik w
  `retention_runs`. Ekran `/administracja/retencja`: włączenie wymaga zaznaczenia potwierdzenia nieodwracalności.
- Dziennik zmian: przy fladze retencji `private.audit_row_change` zapisuje tylko nazwy zmienionych kolumn i nowe
  wartości (`old_data` = {kolumna: "retencja D-060"}). Zwykły wpis skopiowałby stację i paragon do dziennika, którego
  nie da się poprawić (łańcuch skrótów), więc pseudonimizacja byłaby pozorna. Wpis zostaje w łańcuchu (kto, kiedy,
  który wiersz). Dawne wpisy dziennika (sprzed retencji) dalej zawierają stare wartości: znane ograniczenie.
- Odczyty licznika: wyjątek w strażniku niezmienności (FG024) tylko dla `recorded_by → null` przy fladze retencji;
  `voided_by` zostaje (ograniczenie wiąże go z datą i powodem unieważnienia).
- Nie ruszamy: rezerwacji (osoba zostaje przy rezerwacji; decyzja przy planie etapu 2), dziennika zmian, wydań aut
  (`vehicle_usages`: kto wydał i przyjął), alertów i spraw.
- Dlaczego: sumy raportów bez zmian (test: kwoty, litry, km i liczba rezerwacji przed i po), dane zadania
  (listopad 2026) nienaruszone; flaga transakcji `fleet_guard.retention` ustawiana tylko w funkcji (PostgREST nie
  wywołuje `set_config`).
- Koszt / ryzyko: nieodwracalne po włączeniu; kopie zapasowe Supabase dalej zawierają dane (okres kopii planu).
- Skąd pomysł: polecenie etapu 2; czyszczenie dziennika przy retencji i wyjątek strażnika odczytów: propozycja AI.
- Ślad: `supabase/migrations/20261226221440_d060_retention.sql`, `retention_d060.test.sql` (34 testy; funkcja bez tabel tymczasowych, `db lint` czysty dla nowych funkcji),
  `tests/api/retention.test.ts`, `tests/unit/tessie/cron-and-config.test.ts` (retencja w cronie), e2e krok 25,
  `docs/RUNBOOK.md` („Retencja: włączenie na produkcji”).

### D-059: Zdrowie danych i rejestr uruchomień reguł
- Data: 2026-12-26 | Faza: etap 2, funkcja 10 polecenia (w planie dziewiąta) | Status: PRZYJĘTA
- Kontekst: reguły są tak dobre jak dane. Admin nie wiedział, czy import za miesiąc jest kompletny, czy Tessie
  i cron działają, kiedy reguły uruchomiły się ostatnio (nie było rejestru uruchomień).
- Decyzja: tabela `public.rule_runs` (wyzwalacz import | return | button | tessie | cron, początek i koniec, ocenione
  i nowe alerty, stan, krótki kod błędu): zapis tylko przez `public.record_rule_run()` z EXECUTE dla service_role
  (jak `record_alerts`), czyta admin, bez edycji, usuwania i TRUNCATE. `runRules(trigger)` zapisuje każde
  uruchomienie (także nieudane, z kodem PostgREST albo nazwą klasy błędu, nigdy treścią). Panel
  `/administracja/zdrowie`: ostatni import CSV, brak transakcji kartą za zakończony miesiąc dla auta spalinowego
  wydawanego w tym miesiącu, ostatnia synchronizacja Tessie albo „wyłączone”, ostatni cron (z `sync_runs`
  i `rule_runs`), ostatnie uruchomienie reguł. Stany „w porządku / uwaga / problem / wyłączone” kolorem paska
  i tekstem; progi: import 35 dni, Tessie i cron 26 h (Vercel Hobby: raz na dobę), reguły 7 dni.
- Dlaczego: czysta funkcja ocen (`lib/health/checks.ts`) z testem progów; rejestr jak dziennik techniczny, bez
  danych osobowych, więc bez wpisów w `audit_log`.
- Koszt / ryzyko: rejestr rośnie (kilka wierszy dziennie); retencja (D-060) może go objąć. „Brak transakcji” to
  wskazówka (auto mogło nie tankować), dlatego stan „uwaga”, nie „problem”.
- Skąd pomysł: polecenie etapu 2; cron z dwóch źródeł i Tessie wyłączona = „wyłączone”, nie problem: propozycja AI.
- Ślad: `supabase/migrations/20261226220646_d059_rule_runs.sql`, `rule_runs_d059.test.sql` (14 testów),
  `tests/api/rule-runs.test.ts`, `tests/unit/health/checks.test.ts`, `tests/unit/rules/run-log.test.ts`, e2e krok 24.

### D-058: Podpowiedź tańszego auta przy rezerwacji
- Data: 2026-12-26 | Faza: etap 2, funkcja 9 polecenia (w planie ósma) | Status: PRZYJĘTA
- Kontekst: pracownik wybiera auto bez wiedzy o koszcie; przy dłuższej trasie różnica między autami jest duża
  (100 km: Tesla 12 zł, Octavia 39,65 zł przy cenach z seeda).
- Decyzja: w /rezerwuj zwinięty blok „Porównaj koszt przejazdu (opcjonalnie)” nad formularzem: pole „szacowane km”
  (1–5000), lista wolnych aut z szacunkiem km × spalanie × bieżąca cena, oznaczenie „najtańsze”, „wybierz” ustawia
  auto w formularzu. Auta zajęte w wybranym terminie pominięte (ta sama funkcja kolizji co podgląd). Z JS na żywo
  dla terminu z formularza; bez JS osobny formularz GET z `km`, serwer renderuje porównanie dla domyślnego terminu
  (teraz + 2 h). Dane: kolumny `vehicles`, które pracownik już czyta (spalanie, cena bieżąca); historia cen zostaje
  dla admina i księgowości. Bez migracji. Wspólny wzór kosztu z raportem (`costOf`).
- Inaczej niż w poleceniu: pole schowane pod „Porównaj koszt” (zwinięte domyślnie), żeby nie wydłużać ścieżki
  rezerwacji ≤ 30 s; e2e sprawdza, że domyślnie jest zwinięte.
- Koszt / ryzyko: bez JS porównanie nie zna terminu z formularza (tylko domyślny); szacunek z ceny bieżącej, nie
  z dnia wyjazdu.
- Skąd pomysł: polecenie etapu 2; „wybierz” z listy i wspólny `costOf`: propozycja AI.
- Ślad: `lib/reservations/cost-hint.ts`, `tests/unit/reservations/cost-hint.test.ts`, e2e krok 23.

### D-057: Wykorzystanie floty (raport)
- Data: 2026-12-26 | Faza: etap 2, funkcja 8 polecenia (w planie siódma) | Status: PRZYJĘTA
- Kontekst: decyzja „sprzedać, wynająć, zostawić” wymaga wiedzy, ile dni auto faktycznie jeździ i ile kosztuje km.
- Decyzja: zakładka „Wykorzystanie” w /raporty (admin, księgowość) dla okresu z góry strony. Dzień roboczy z
  rezerwacją: dowolna nieanulowana rezerwacja nakładająca się na dzień lokalny (Europe/Warsaw). km i koszt z raportu
  kosztów (`loadCostData`, szacunek km × spalanie × cena z dnia wydania), koszt/km. Poniżej 20%: „rozważ sprzedaż lub
  najem” (kolorem warn i tekstem). Karty na telefonie i szerokim ekranie, pasek postępu. CSV przez `lib/csv/export`,
  także w paczce ZIP. Auto nieaktywne bez danych w okresie pominięte. Bez migracji (sesja, RLS).
- Inaczej niż w poleceniu: dni robocze to pon.–pt. bez świąt ustawowych w Polsce (stałe daty, Wigilia od 2025 r.,
  Poniedziałek Wielkanocny i Boże Ciało liczone od Wielkanocy). Dlaczego: bez świąt wykorzystanie w maju i grudniu
  byłoby zaniżone (np. grudzień 2026: 21 dni roboczych zamiast 23), a próg 20% fałszywie wskazywałby auto do sprzedaży.
- Koszt / ryzyko: lista świąt w kodzie; zmiana ustawy wymaga zmiany `lib/reports/holidays.ts` (test pokazuje lata).
- Skąd pomysł: polecenie etapu 2; święta i pominięcie nieaktywnych aut: propozycja AI.
- Ślad: `lib/reports/holidays.ts`, `lib/reports/utilization.ts`, `tests/unit/reports/utilization.test.ts`, e2e krok 22.

### D-056: „Moje dane”: kopia danych osoby (RODO art. 15 i 20)
- Data: 2026-12-26 | Faza: etap 2, funkcja 6 | Status: PRZYJĘTA
- Kontekst: dostęp do danych był tylko „na wniosek do kadr” (/prywatnosc). Polecenie: samoobsługowa kopia danych
  w formacie do przeniesienia, bez danych innych osób, z limitem i śladem w dzienniku.
- Rozważane opcje: A) zapytania sesją osoby (RLS) i składanie w aplikacji (RLS nie daje osobie wszystkiego, np.
  odczytów przy jej wydaniu wpisanych przez admina, a daje autorów jako identyfikatory); B) jedna funkcja w bazie
  bez parametru osoby, która wybiera dane po `auth.uid()` i zastępuje inne osoby słowami.
- Decyzja: B. `public.export_my_data(format)`: profil, rola, rezerwacje, wydania i zwroty, odczyty (przy moich
  wydaniach albo wpisane przeze mnie; przy cudzym wydaniu bez jego identyfikatora), transakcje, przejazdy
  i ładowania moich rezerwacji, dodane cele, alerty, w których jestem powiązany (reguła, auto, okres, stan,
  podstawa; bez opisu i dowodów), moje wyjaśnienia i historia eksportów. Autorzy jako „ja” / „inna osoba”. Limit
  3 na godzinę (FG034, blokada doradcza na osobę), rejestr `data_exports` (osoba swoje, admin wszystkie; dziennik
  zmian). `public.my_data_summary()`: liczby bez zużywania limitu. Ekran `/moje-dane` (link: imię w nagłówku
  i /prywatnosc), pobranie przez POST `/moje-dane/eksport` (kontrola Origin, wspólna z teczką: `lib/http/same-origin`):
  JSON albo ZIP z CSV przez `lib/csv/export` i `lib/csv/zip`. Dostępne dla każdej roli.
- Dlaczego: zakres i maskowanie w jednym miejscu w bazie, więc REST zwraca to samo co ekran (test:api: eksport A bez
  identyfikatorów B, nawet gdy B założyła rezerwację A i wpisała zwrot).
- Koszt / ryzyko: pola tekstowe wpisane przez innych o mojej rezerwacji (powód zmiany, powód zwrotu przez admina)
  wchodzą do kopii, bo dotyczą mnie; mogą zawierać nazwiska. Dziennik zmian (`audit_log.actor_id`) nie wchodzi do
  kopii: zawiera dane innych osób, dostęp do niego na wniosek.
- Skąd pomysł: polecenie etapu 2; liczby bez limitu, link z imienia w nagłówku: propozycja AI.
- Ślad: `supabase/migrations/20261226214903_d056_my_data.sql`, `my_data_d056.test.sql` (22 testy),
  `tests/api/my-data.test.ts`, `tests/unit/me/data.test.ts`, e2e krok 21.

### D-055: Teczka sprawy z PDF i weryfikacją skrótu SHA-256
- Data: 2026-12-26 | Faza: etap 2, funkcja 4 polecenia (w planie piąta) | Status: PRZYJĘTA
- Kontekst: wyjaśnianie nadużyć wymaga zebrania kilku alertów, notatek i wyjaśnień w jednym miejscu oraz dokumentu
  do przekazania (kadry, zarząd), którego zgodność da się później sprawdzić.
- Rozważane opcje (PDF): A) `pdf-lib` + `@pdf-lib/fontkit` + osadzona Noto Sans (OFL); B) własny generator PDF;
  C) druk HTML w przeglądarce (odpada: skrót musi powstać na serwerze). Przechowywanie pliku: tak / nie.
- Decyzja: A, bez przechowywania pliku. Tabele `cases`, `case_alerts` (alert w najwyżej jednej otwartej sprawie,
  trigger z blokadą wiersza alertu), `case_notes` (bez edycji i usuwania), `case_exports` (numer z bazy, skrót
  i liczba stron zapisywane raz przez autora eksportu): tylko admin (RLS), granty kolumnowe, dziennik zmian, bez
  TRUNCATE, bez dostępu klucza secret. Eksport: POST `/sprawy/<id>/pdf` (kontrola Origin względem Host), wiersz
  eksportu → PDF z danych sesji admina (alerty z danymi źródłowymi, progi wersji reguły, osoby powiązane,
  wyjaśnienia, oś czasu okresu alertu ±1 dzień bez dziennika, notatki, ramka „Alert nie wskazuje winnego”, stopka
  z numerem eksportu) → skrót SHA-256 w bazie → dopiero wtedy plik (`attachment`, `no-store`). Weryfikacja
  `/sprawy/weryfikacja`: skrót wgranego pliku porównany z `case_exports`, pliku nie zapisujemy. Czcionki z podzbiorem
  znaków (plik ok. 20 KB), znaki spoza czcionki (→, ≥) zamieniane na ASCII.
- Inaczej niż w poleceniu: limit weryfikacji 3,5 MB zamiast 10 MB, a generator odmawia pliku większego niż 3,5 MB.
  Dlaczego: Server Actions mają w aplikacji limit 4 MB dla wszystkich formularzy; podniesienie go do 10 MB
  dotyczyłoby każdej akcji (także przed logowaniem). Teczka 12 alertów to kilkadziesiąt KB, więc każdy wydany plik
  da się zweryfikować, a większy plik na pewno nie jest naszym eksportem.
- Koszt / ryzyko: dwie nowe zależności (pdf-lib 1.17.1, @pdf-lib/fontkit 1.1.1, ostatnie wydania z 2021 r.,
  bez znanych podatności w audycie pnpm) i 1,6 MB czcionek w repozytorium. PDF zawiera dane osobowe: tylko admin.
  Eksport przerwany po zapisie wiersza zostaje „nieukończony” (widoczny na liście, plik nie został wydany).
- Skąd pomysł: polecenie etapu 2; brak pliku w bazie, kontrola Origin, limit 3,5 MB: propozycja AI.
- Ślad: `supabase/migrations/20261226213556_d055_cases.sql`, `cases_d055.test.sql` (33 testy),
  `tests/api/cases.test.ts`, `tests/unit/cases/dossier.test.ts`, e2e krok 20, `lib/pdf/fonts/README.md`.

### D-054: Wyjaśnienia pracowników do alertów (pracownik widzi swoje alerty z maskowaniem)
- Data: 2026-12-26 | Faza: etap 2, funkcja 5 polecenia (w planie czwarta) | Status: PRZYJĘTA
- Kontekst: osoba powiązana z alertem nie miała jak przedstawić swojej wersji; admin wyjaśniał sprawy poza
  aplikacją. Analiza Z-08 i D-018: pracownik nie widzi alertów. Polecenie: pracownik widzi alerty, w których jest
  powiązany, bez cudzych danych, dodaje wyjaśnienie, admin potwierdza je przy zamknięciu.
- Rozważane opcje: A) widok z `security_invoker` i polityką RLS na `alerts` dla osoby powiązanej (wtedy pracownik
  czytałby wszystkie kolumny alertu, w tym dowody i opis z danymi innych osób); B) funkcja `public.my_alerts()`
  z maskowaniem w bazie, tabele alertów bez zmian uprawnień.
- Decyzja: B. `my_alerts()` zwraca regułę, auto, okres, stan, podstawę powiązania (teksty ogólne z reguł, bez
  nazwisk), liczbę innych osób powiązanych i własne wyjaśnienie; bez dowodów (identyfikatory transakcji, odczytów)
  i bez opisu alertu. Tabela `alert_explanations`: jedno wyjaśnienie osoby na alert, 1–1000 znaków; dodaje
  i poprawia osoba powiązana, dopóki alert jest otwarty (RLS z `private.can_explain`); poprawka po przeczytaniu
  przywraca „nieprzeczytane”; usuwania nie ma; dziennik zmian. Czyta autor i admin; księgowość nie (minimalizacja,
  decyzja przy planie etapu 2). `close_alert(alert, komentarz, potwierdzenie)`: nieprzeczytane wyjaśnienie bez
  potwierdzenia = FG033, potwierdzenie oznacza je jako przeczytane; stara sygnatura woła nową bez potwierdzenia
  (aplikacja sprzed wdrożenia nie zamknie alertu z nieprzeczytanym wyjaśnieniem). `mark_alert_explanations_seen`
  dla admina. Ekrany: `/wyjasnienia` i `/wyjasnienia/<id>` (pracownik; admin z „Moje”), zakładka w pasku
  pracownika, informacja w „Moje”, sekcja „Wyjaśnienia osób powiązanych” w alercie admina.
- Dlaczego: maskowanie w bazie, a nie w aplikacji, więc REST z sesją pracownika zwraca to samo co ekran (test:api).
  Potwierdzenie w funkcji zamknięcia, więc nie da się go pominąć wywołaniem RPC.
- Koszt / ryzyko: pracownik widzi, że alert dotyczy auta w okresie jego rezerwacji, i liczbę innych osób; to
  świadome poszerzenie względem Z-08 (README „Zmiany względem analizy”). Nie wysyłamy powiadomień (e-mail odłożony
  w fazie 10): pracownik dowiaduje się z „Moje”.
- Skąd pomysł: polecenie etapu 2; funkcja zamiast widoku, liczba zamiast osób i potwierdzenie w bazie: propozycja AI.
- Ślad: `supabase/migrations/20261226192934_d054_alert_explanations.sql`, `alert_explanations_d054.test.sql`
  (28 testów), `tests/api/alert-explanations.test.ts`, e2e krok 19.

### D-053: Oś czasu auta (rezerwacje, wydania, licznik, karta, Tesla, alerty, dziennik)
- Data: 2026-12-26 | Faza: etap 2, funkcja 2 polecenia (w planie trzecia) | Status: PRZYJĘTA
- Kontekst: wyjaśnienie alertu wymaga skakania między ekranami (rezerwacje, transakcje, licznik). Polecenie: jedna
  oś, okres do 3 miesięcy, filtr rodzaju, kolory według źródła, luki licznika i zdarzenia poza rezerwacją, link z alertu.
- Rozważane opcje: A) funkcja w bazie zwracająca jednolite wiersze; B) zapytania sesją użytkownika (RLS) i czysta
  funkcja TS, która składa oś i liczy oznaczenia tą samą zasadą pokrycia co reguły.
- Decyzja: B. `/auta/<id>/os-czasu` dla admina i księgowości. Pokrycie z `lib/rules/coverage` (attachUsage), więc
  „poza rezerwacją” znaczy to samo co w R-02, R-06, R-07; luka licznika z tolerancją aktywnej wersji R-04. Dziennik
  zmian: tylko admin (RLS bez zmian), tylko tabela, operacja, autor i czas, bez treści wiersza. Okres od–do (daty
  lokalne, najwyżej 92 dni, domyślnie bieżący miesiąc), filtr rodzajów jako chipy (działa bez JS). Kolory źródeł
  w motywie (`--color-src-*`); stan (poza rezerwacją, luka) zawsze kolorem danger i tekstem. Telefon: lista dniami,
  szerszy ekran: kolumna dnia. Link „Oś czasu auta w okresie alertu” (okres ±1 dzień) i „Oś czasu” na stronie auta.
- Dlaczego: bez nowej funkcji w bazie i bez poszerzania uprawnień; jedna definicja pokrycia dla reguł i ekranu;
  test jednostkowy na danych zadania pokazuje te same miejsca co golden.
- Koszt / ryzyko: kilka zapytań na wyświetlenie (do 1000 wierszy na źródło, ostrzeżenie przy limicie); księgowość
  wchodzi na oś tylko z alertu (nie ma ekranu aut).
- Skąd pomysł: polecenie etapu 2; wspólna zasada pokrycia i dziennik bez treści: propozycja AI.
- Ślad: `lib/timeline/build.ts`, `lib/timeline/queries.ts`, `tests/unit/timeline/build.test.ts`, e2e krok 18.

### D-052: Progi reguł testowane na historii („co jeśli”) i zapisywane jako nowa wersja
- Data: 2026-12-26 | Faza: etap 2, funkcja 3 polecenia (w planie druga) | Status: PRZYJĘTA
- Kontekst: zmiana progu reguły bez podglądu to zgadywanie: nie wiadomo, ile alertów zniknie, a ile dojdzie.
  Polecenie: podgląd na okresie do 12 miesięcy, zapis osobnym przyciskiem z komentarzem, progi z bazy.
- Rozważane opcje: A) podgląd w bazie (reguły w SQL); B) podgląd w aplikacji: te same czyste funkcje TS co silnik,
  fakty z bazy kluczem secret, dwie oceny i różnica po `dedupe_key`; C) zapis wersji testowej i ponowne uruchomienie.
- Decyzja: B. `/administracja/reguly` (aktywne progi) i `/administracja/reguly/<kod>` (podgląd GET: pełne miesiące,
  1–12, nie po bieżącym; progi z zakresu opisu reguły; liczby „przy obecnych”, „przy nowych”, „różnic” i lista: znika,
  nowy, zmienia się; historia wersji z autorem i komentarzem). Zapis: `public.save_rule_version()` (aktywny admin,
  komentarz 10–500, klucze progów jak wersja 1, liczby nieujemne, inne niż aktywne, numer pod blokadą doradczą).
  Zakresy progów sprawdza aplikacja według opisu reguły; silnik odrzuca progi spoza opisu (zatrzymuje uruchomienie
  zamiast liczyć z domysłem). „Zmienia się” pomija pola dowodów, które tylko powtarzają próg.
- Dlaczego: podgląd daje dokładnie wynik silnika (te same funkcje, te same fakty); nic nie trafia do alertów ani
  wersji bez osobnej decyzji; tylko admin (strona i akcja sprawdzają rolę, dane i tak czyta klucz secret).
- Koszt / ryzyko: podgląd 12 miesięcy wczytuje wszystkie fakty z okresu (flota 4 aut: setki wierszy; przy dużej flocie
  potrzebny limit). Nowy próg działa od następnego uruchomienia reguł; otwarte alerty zostają z wersją, z którą powstały.
  e2e nie zapisuje wersji (niezmienne, autor blokowałby usunięcie konta testowego); zapis sprawdza pgTAP.
- Skąd pomysł: polecenie etapu 2; różnica po kluczu deduplikacji i pomijanie echa progu: propozycja AI.
- Ślad: migracja `d052_save_rule_version`, `rule_versions_d052.test.sql`, `tests/unit/rules/what-if.test.ts`,
  `tests/api/rule-versions.test.ts`, e2e krok 17.

### D-051: Wersja reguły i progi zapisane w alercie; progi reguł jako parametry z bazy
- Data: 2026-12-26 | Faza: etap 2, funkcja 1 | Status: PRZYJĘTA
- Kontekst: alert nie mówił, z jakimi progami powstał, więc po zmianie progu nie dałoby się odtworzyć, dlaczego
  stary alert jest, a nowy nie. Funkcja 3 etapu („co jeśli”) wymaga progów w bazie, a nie w kodzie.
- Rozważane opcje: A) wersja jako numer w kodzie (stała w pliku reguły); B) tabela `rule_versions` z progami jako
  jsonb, aktywna = najwyższa wersja, alert z kopią progów; C) progi w tabeli bez wersji (nadpisywane).
- Decyzja: B. `public.rule_versions` (niezmienna, także dla właściciela bazy; dziennik zmian; czyta admin,
  księgowość i silnik kluczem secret). Wersja 1 każdej reguły = dotychczasowe stałe. Reguła opisuje progi w kodzie
  (klucz, etykieta, jednostka, zakres, domyślna) i liczy z parametrami; silnik czyta aktywne wersje z bazy i odrzuca
  progi niezgodne z opisem. `alerts.rule_version` i `alerts.rule_params`: wersję podaje silnik, progi kopiuje baza
  z `rule_versions` (nie ze szkicu). Szkic bez wersji = 1 (stara aplikacja w czasie wdrożenia). `dedupe_key` nie zależy
  od wersji. R-01 dostał trzeci próg: zapas spalania ponad normę (1,0 l/100 km, scenariusz A z D-019).
  R-09: tolerancja spóźnienia jest progiem, ale pokrycie zdarzeń (30 min, coverage.ts) zostaje stałe, bo jest wspólne
  dla R-02, R-06 i R-10.
- Dlaczego: niezmienne wersje dają ślad „z czym powstał alert” bez odtwarzania historii; kopia progów w alercie
  działa też bez złączenia; reguły zostają czystymi funkcjami (D-007), zmienia się tylko źródło progów.
- Koszt / ryzyko: progi w kodzie i w wersji 1 muszą się zgadzać (test API porównuje); service_role czyta jedną
  tabelę więcej (meta-test zaktualizowany).
- Skąd pomysł: polecenie etapu 2 (funkcja 1), rozszerzone o progi z bazy z funkcji 3.
- Ślad: migracja `d051_rule_versions`, testy `rule_versions_d051.test.sql`, `tests/unit/rules/registry.test.ts`,
  golden (wersja 1), `tests/api/rules-engine.test.ts`.

### D-050: Raporty: jeden okres, zakładki, zamknięcie okresu z paczką ZIP; „Jak ostatnio”; naklejka QR na aucie
- Data: 2026-12-26 | Faza: 10 (analiza stanu) | Status: PRZYJĘTA
- Kontekst: analiza stanu (`.private/ANALIZA_STANU.md`): F-7 (dwa modele okresu na /raporty, koszty pod listą
  transakcji, domyślnie bieżący miesiąc, choć księgowość zamyka poprzedni), ulepszenia 2, 5, 8 i 11. Decyzja: „robimy
  wszystko”; QR: ważność 15 min, naklejka na aucie i powrót po logowaniu (pytanie z 2026-12-26).
- Rozważane opcje: paczka jako kilka linków albo jeden ZIP (biblioteka albo własny kod); naklejka z tokenem albo
  z samym id auta; „Przedłuż” jako nowa rezerwacja od końca obecnej albo wydłużenie trwającej.
- Decyzja: jeden okres od–do na całej stronie (miesiąc = skrót), zakładki „Zamknięcie okresu / Transakcje / Koszty”,
  1.–10. dnia domyślnie poprzedni pełny miesiąc. Zamknięcie: tankowania bez rezerwacji, otwarte alerty z okresu,
  koszt, karta − szacunek, „Pobierz wszystko” (ZIP bez kompresji, własny kod `lib/csv/zip.ts`, CSV przez
  `lib/csv/export`). Koszty na telefonie jako karty; dwie osoby o tym samym imieniu: „(1)”, „(2)” bez e-maila.
  „Jak ostatnio”: auto i cele z ostatniej rezerwacji (bez celów ukrytych). Naklejka: `/auto/<id>` bez tokenu
  (odbiór lub zwrot własnej rezerwacji tego auta, inaczej formularz z autem), strona do druku dla admina.
- Dlaczego: księgowość rozlicza miesiąc jednym ekranem i jednym plikiem; bez zależności; naklejka nie jest sekretem,
  bo działa dopiero po zalogowaniu, a odbiór i zwrot sprawdza baza.
- Koszt / ryzyko: „Przedłuż” NIE wdrożone: nowa rezerwacja przyklejona do trwającej daje fałszywe R-09 i R-10
  (pokrycie po końcu sięga tylko do początku następnej). Wymaga decyzji o zmianie D-041 (osobny wpis po decyzji).
  „Jak ostatnio” działa tylko z JS (bez JS formularz zostaje jak był).
- Skąd pomysł: analiza stanu (propozycja AI przyjęta); numer zamiast e-maila i rezygnacja z „Przedłuż” propozycja AI.
- Ślad: commity `cf53d23`, `26349e6`, `84db6cb`, `ebcaa9b`; testy `tests/unit/csv/zip.test.ts`, `costs.test.ts`,
  `vehicles/sticker.test.ts`, e2e krok 14 i 16.

### D-049: Historia cen paliwa i energii (cena od dnia)
- Data: 2026-12-26 | Faza: 10 (analiza stanu) | Status: PRZYJĘTA
- Kontekst: ulepszenie 3. Raport kosztów brał bieżącą cenę auta, więc zmiana ceny przeliczała zamknięty miesiąc
  (ryzyko opisane w D-044).
- Rozważane opcje: A) tabela cen od dnia i cena bieżąca w `vehicles` utrzymywana triggerami w obie strony;
  B) tylko tabela (formularz auta bez ceny); C) cena zapisana przy wydaniu auta w `vehicle_usages`.
- Decyzja: A. `public.vehicle_prices` (auto, cena > 0, `valid_from` jako data lokalna, jedna na dzień; RLS: czyta
  admin i księgowość, zapisuje admin; dziennik zmian). Zmiana ceny w danych auta = wpis od dziś; wpis obowiązujący
  dziś ustawia cenę bieżącą. Raport: cena z dnia wydania (Europe/Warsaw), użycie sprzed pierwszego wpisu bierze
  najstarszą cenę. Na /auta/[id] „Historia cen” (dodanie z datą, także wstecz, usunięcie pomyłki).
- Dlaczego: formularz auta i lista aut działają bez zmian; cena wstecz jest jawna i w dzienniku; C nie daje poprawić
  błędnej ceny.
- Uzupełnienie po przeglądzie fazy (S-11): cena ustawiona w aucie przez trigger synchronizacji nie tworzy wpisu
  „od dziś” (`pg_trigger_depth() > 1`); wcześniej poprawka wpisu wstecznego zamrażała cenę bieżącą.
- Koszt / ryzyko: cena z datą przyszłą zmienia raport od swojej daty, ale cenę bieżącą w danych auta dopiero przy
  następnym zapisie ceny (bez crona). Wpis wstecz zmienia minione raporty (świadomie, z dziennikiem).
- Skąd pomysł: analiza stanu (propozycja AI przyjęta); opcja A propozycja AI.
- Ślad: migracja `20261226175716_d049_vehicle_price_history.sql`, commity `b593e82`, `91fdd19`;
  `vehicle_prices_d049.test.sql` (17 asercji), `costs.test.ts`.

### D-048: Admin zmienia cudze rezerwacje (przeniesienie, anulowanie, skrócenie) zawsze z powodem
- Data: 2026-12-26 | Faza: 10 (analiza stanu) | Status: PRZYJĘTA
- Kontekst: F-2: wyłączenie auta z przyszłą rezerwacją (FG031) było ślepą uliczką: admin nie miał ekranu do cudzych
  rezerwacji, a `vehicle_id` nie ma uprawnienia UPDATE.
- Rozważane opcje: uprawnienie UPDATE (vehicle_id) dla admina przez REST albo funkcja bazy z kontrolą stanu
  i komentarzem.
- Decyzja: `public.admin_change_upcoming_reservation` (admin, komentarz 10–500 znaków, tylko rezerwacja przed odbiorem
  i ponad 30 min przed początkiem; anulowanie albo inne auto i/lub termin; kolizja 23P01, wyłączone auto FG017,
  termin wstecz FG001). Rozpoczętą poprawia dalej `admin_amend_reservation` (anulowanie, zakończenie teraz).
  Ekrany `/rezerwacje` (filtr auta i osoby) i `/rezerwacje/[id]`; na `/auta/[id]` lista rezerwacji blokujących
  wyłączenie; link z `/uzytkownicy`; powód widzi osoba w „Moje”.
- Dlaczego: przyszła rezerwacja nie pokrywa jeszcze zdarzeń, więc zmiana nie przesuwa alertów; komentarz w wierszu
  i w dzienniku jak przy D-040.
- Koszt / ryzyko: bez powiadomienia osoby (e-mail odłożony); pracownik dowie się w „Moje”.
- Skąd pomysł: analiza stanu (propozycja AI przyjęta).
- Ślad: migracja `20261226174901_d048_admin_change_upcoming_reservation.sql`, commity `a9f6219`, `f523222`,
  `12872c4`; `admin_reservations_d048.test.sql` (16), `tests/unit/reservations/admin.test.ts`, e2e krok 16.

### D-047: Moderacja wspólnej listy celów i blokada auta przy zapisie rezerwacji
- Data: 2026-12-26 | Faza: 10 (analiza stanu) | Status: PRZYJĘTA
- Kontekst: F-4 (lista rośnie bez kontroli, alfabetycznie, wpisy na „!” wypychają prawdziwe cele, znaki formatujące
  Unicode), S-5 (wyścig: wyłączenie auta i nowa rezerwacja), S-9 (`created_at` celu czytelne dla wszystkich).
- Rozważane opcje: usuwanie celów albo ukrywanie; sortowanie po dacie albo po liczbie użyć.
- Decyzja: ukrywanie i poprawa nazwy przez admina (`/cele`), limit 5 nowych celów na dobę na osobę (blokada
  doradcza, FG032), odrzucenie znaków formatujących (constraint NOT VALID dla starych wierszy), licznik użyć
  utrzymywany triggerem i lista według niego (8 na wierzchu, reszta pod „Więcej”), odczyt bez `created_at`.
  Rezerwacja blokuje wiersz auta `for share` i odrzuca wyłączone auto (FG017 przed RLS).
- Dlaczego: ukryty cel zostaje w starych rezerwacjach; najczęstsze cele pod kciukiem; wyścig zamknięty w bazie.
- Koszt / ryzyko: rezerwacja wyłączonego auta daje teraz FG017 zamiast 42501 (testy D5 poprawione).
- Uzupełnienie po przeglądzie fazy (S-12, S-13, S-18, migracja `phase10_review_fixes`): licznik rośnie przy odbiorze
  auta, nie przy zapisie rezerwacji (pętla zapisz–anuluj przez REST wypychała cel na górę); zmiana samego licznika
  poza dziennikiem; stare cele ze znakami formatującymi oczyszczone i ograniczenie zwalidowane.
- Skąd pomysł: analiza stanu (propozycja AI przyjęta).
- Ślad: migracja `20261226174136_d047_purposes_moderation_vehicle_lock.sql`, commity `6e6e5ca`, `56514f9`;
  `reservation_purposes_d047.test.sql` (16).

### D-046: Kod QR ważny 15 minut, wydanie tylko osobie, która może jeździć; powrót po logowaniu; licznik Tesli
- Data: 2026-12-26 | Faza: 10 (analiza stanu) | Status: PRZYJĘTA
- Kontekst: S-2 (wydanie po kodzie nie sprawdzało właściciela), S-3 (kod ważny do 14 dni), S-8 (kod poza dziennikiem),
  F-9 (ekran pracownika nie odświeżał się), ulepszenie 9 (po logowaniu strona startowa zamiast kodu), F-1 (Tesla
  bez Tessie: 0 km i 0 zł w kosztach).
- Rozważane opcje: TTL 15 min albo do końca odbioru; powrót przez parametr `next` tylko dla /wydanie albo dla każdej
  strony.
- Decyzja: kod 15 min od pokazania (FG028), wydanie tylko aktywnemu pracownikowi lub adminowi (`private.can_drive`,
  FG029), pokazanie i użycie kodu w dzienniku bez skrótu tokenu; ekran „Moje” odświeża się co 5 s, kod znika po
  15 min. Powrót po logowaniu na każdą stronę (`x-fleet-guard-path` z proxy, `safeNextPath`). Tesla bez przejazdów:
  km z licznika przy wydaniu i zwrocie, bez danych brak km (nie 0); licznik Tesli wymagany, gdy Tessie wyłączone.
- Dlaczego: link z kodem leży w historii telefonu i logach; zmiana roli lub wyłączenie konta działa od razu.
- Koszt / ryzyko: token przechodzi przez URL logowania (krótko, 15 min). Wymóg licznika Tesli tylko w akcjach.
- Skąd pomysł: analiza stanu i przegląd bezpieczeństwa (propozycja AI przyjęta; zakres QR wybrany 2026-12-26).
- Ślad: migracja `20261226173744_d046_handover_qr_hardening.sql`, commity `a97a29f`, `b17883a`, `6391b02`, `cb48497`;
  `handover_qr_d046.test.sql` (12), `review_gaps_f6.test.sql` (6), `login-redirect.test.ts`.

### D-045: Rodzaje raportu kosztów (wg osoby, wg auta, szczegóły użyć)
- Data: 2026-12-17 | Faza: 9 (rozwój po MVP) | Status: PRZYJĘTA
- Kontekst: polecenie: w /raporty wybór rodzaju raportu kosztów z istniejących danych, okres od–do, tabela i CSV
  z wierszem SUMA; bez migracji i bez nowych danych.
- Rozważane opcje: suma kosztu liczona z zsumowanych km w grupie (jak w D-044) albo koszt na użycie i suma użyć.
- Decyzja: cztery widoki z tych samych danych: osoba i auto (D-044, domyślny), wg osoby, wg auta (szacunek wobec
  tankowań kartą i różnica karta − szacunek), szczegóły użyć (licznik od–do: spalinowe z odczytów wydania i zwrotu,
  Tesla z przejazdów przypisanych do rezerwacji). Jeden opis kolumn dla tabeli i CSV (UTF-8 z BOM, średnik, przecinek
  dziesiętny, ochrona przed formułami), wiersz SUMA, nazwa pliku z rodzajem i okresem. Koszt liczony na użycie
  i zaokrąglany do grosza, widoki sumują koszty użyć.
- Dlaczego: ta sama suma w każdym widoku; tabela i CSV nie mogą się rozjechać; bez migracji.
- Koszt / ryzyko: „Osoba i auto” może różnić się o grosz od wersji z D-044. Różnica karta − szacunek porównuje
  tankowania według chwili transakcji z użyciami według chwili wydania, więc na granicy okresu może się przesunąć;
  Tesla nie ma tankowań kartą (różnica ujemna). Widok „wg auta” obejmuje też auta z tankowaniem bez użycia.
- Skąd pomysł: rodzaje raportów z polecenia; koszt na użycie i wspólny opis kolumn propozycja AI.
- Ślad: commit `a0f9ef4` (`lib/reports/costs.ts`, `lib/reports/exports.ts`, `/raporty`); test:golden 9 alertów.

### D-044: Zarządzanie autami (/auta), zdjęcia w prywatnym buckecie, raport kosztów osoba × auto
- Data: 2026-12-17 | Faza: 9 (rozwój po MVP) | Status: PRZYJĘTA
- Kontekst: polecenie: ekran /auta dla admina (dane, zdjęcie, wyłączanie zamiast usuwania), zdjęcie i nadwozie
  w formularzu rezerwacji, raport kosztów osoba × auto za okres z sumą i CSV. Raport „na osobę” odchodzi od analizy
  (§ „Celowo nie budujemy”: statystyki „na osobę”, profilowanie). „Spalanie na 100 km” auta spalinowego to już
  `fuel_norm_l_100km`, z której liczą R-01 i R-03.
- Rozważane opcje: raport osoba × auto albo tylko na auto; spalanie do kosztów w tej samej kolumnie co norma reguł
  albo w osobnej.
- Decyzja: raport osoba × auto (admin i księgowość), opisany na /prywatnosc jako rozliczenie kosztów, nie ocena
  jazdy; jedna kolumna spalania (spalinowe: norma reguł; elektryczne: nowa `energy_kwh_100km`). Nowe kolumny
  `vehicles`: `body_type` (enum), `fuel_price_pln` (> 0), `photo_path` (format `<auto>/<uuid>.<ext>`); admin może
  zmienić numer rejestracyjny, rodzaju napędu nie zmienia nikt. Dezaktywacja odrzucona przy przyszłej albo trwającej
  rezerwacji lub wydanym aucie (trigger, FG031); rezerwację wyłączonego auta odrzuca już RLS (D5 z F3). Zdjęcia:
  prywatny bucket `vehicle-photos` (3 MB, JPG/PNG/WebP), odczyt przez podpisane URL (1 h) dla aktywnych członków,
  zapis i usuwanie tylko admin; akcja rozpoznaje typ po nagłówku pliku. Koszt: km × spalanie/100 × cena, zaokrąglony
  do grosza na wiersz, suma z wierszy; km spalinowych z odczytów wydania i zwrotu, Tesli z `tesla_drives.reservation_id`;
  użycie w okresie po chwili wydania.
- Dlaczego: koszt wynika z kilometrów i normy auta, a nie z zachowania osoby, a rozliczenie kosztów na pracownika to
  cel biznesowy; jedna liczba spalania zamiast dwóch, które mogą się rozjechać (golden bez zmian: Octavia 6,5 l).
- Koszt / ryzyko: edycja spalania auta spalinowego na /auta zmienia progi R-01 i R-03 dla tego auta (dane, nie stałe
  reguł; zmiana w dzienniku). Ceny bez historii: zmiana ceny przelicza też raport za przeszłe okresy. Raport na osobę
  to dane osobowe w zestawieniu (dostęp: admin i księgowość). Link do /auta jest w skrótach admina na stronie alertów
  (dolny pasek ma już 5 pozycji).
- Skąd pomysł: funkcja z polecenia; warianty raportu i spalania propozycja AI przyjęta; rozpoznawanie typu po
  nagłówku i bucket w migracji (warunkowo, bez Storage w CI) propozycja AI.
- Ślad: migracja `20261217133643_d044_vehicle_admin_photos_costs`; pgTAP `vehicles_admin_d044`; golden 9 alertów.

### D-043: Wydanie auta przez kod QR (dodatkowa droga, wydaje admin)
- Data: 2026-12-17 | Faza: 9 (rozwój po MVP) | Status: PRZYJĘTA
- Kontekst: polecenie: w „Moje” kod QR z linkiem `/wydanie/<token>`, który admin skanuje i wydaje auto tą samą
  logiką co dziś. Obecne `check_out` wydaje auto tylko osobie z rezerwacji, a auto spalinowe wymaga stanu licznika.
- Rozważane opcje: QR jako jedyna droga albo dodatkowa; licznik wpisuje admin albo pracownik przed pokazaniem kodu;
  token jawny (czyta tylko właściciel) albo tylko skrót SHA-256 z nowym kodem przy każdym pokazaniu.
- Decyzja: QR jako dodatkowa droga (samodzielny odbiór bez zmian); licznik wpisuje admin na ekranie wydania; w bazie
  tylko skrót tokenu (`private.handover_tokens`, bez dostępu ról API), nowy kod unieważnia poprzedni. Logika wydania
  wyjęta do `private.check_out_core` i wspólna dla `check_out` i `check_out_by_token`; każde wydanie zużywa kod.
  Funkcje `/rpc`: `issue_handover_token` (osoba z rezerwacji, tylko w oknie odbioru), `handover_preview`
  i `check_out_by_token` (tylko admin). Kod powstaje po dotknięciu „Pokaż kod do wydania”, nie przy renderze strony.
- Dlaczego: bez zmiany procesu z analizy (pracownik dalej odbiera sam w 30 s); wyciek tabeli nie daje działającego
  kodu; jedna logika wydania zamiast kopii; kod nie unieważnia się w trakcie skanowania przez odświeżenie strony.
- Koszt / ryzyko: token jest w ścieżce URL (historia przeglądarki, logi serwera i Vercela), ale jest jednorazowy,
  ważny tylko w oknie odbioru i zastępowany nowym; strona wysyła `Referrer-Policy: no-referrer`. W `checked_out_by`
  i w dzienniku autorem wydania jest admin. Niezalogowany admin po zeskanowaniu trafia na logowanie bez powrotu do
  kodu (trzeba zeskanować ponownie). Nowa zależność: `qrcode`.
- Skąd pomysł: funkcja z polecenia; warianty (dodatkowa droga, licznik u admina, skrót tokenu) propozycja AI przyjęta;
  kod po dotknięciu i wspólna funkcja `check_out_core` propozycja AI.
- Ślad: migracja `20261217124613_d043_handover_qr`; pgTAP `handover_qr_d043`, `meta_security` (lista dozwolonych).

### D-042: Cel rezerwacji z listy (wielokrotny wybór, „Inne”) i mapa miejsca postoju auta
- Data: 2026-12-17 | Faza: 9 (rozwój po MVP) | Status: PRZYJĘTA
- Kontekst: polecenie: cel jako lista wielokrotnego wyboru z „Inne” dopisywanym do wspólnej listy i widżet mapy
  „Gdzie odebrać auto” pod celem. Mapa odchodzi od analizy (§ „Celowo nie budujemy: lokalizacji i map (RODO)”,
  SECURITY.md „Co świadomie pominąłem”). Cel wpisany w „Inne” był dotąd widoczny tylko dla autora, admina
  i księgowości, a na liście zobaczą go wszyscy.
- Rozważane opcje: mapa: A) iframe OSM i link do pełnej mapy, B) tylko link (bez zapytań do OSM do kliknięcia),
  C) bez mapy. „Inne”: A) ostrzeżenie pod polem i usuwanie wpisu przez admina, B) tylko ostrzeżenie, C) bez obu.
  Zapis na listę: polityka INSERT dla sesji użytkownika (polecenie) albo trigger na rezerwacjach.
- Decyzja: mapa A (iframe `loading=lazy`, bez Referer, bez dotyku, całość otwiera pełną mapę OSM); „Inne” A;
  zapis przez akcję serwera sesją użytkownika po zapisaniu rezerwacji, z ograniczeniami w bazie. Tabela
  `reservation_purposes` (RLS: czyta aktywny członek, dopisuje pracownik i admin, usuwa admin, nikt nie zmienia;
  `created_by` nadaje baza, niewidoczne przez API; w dzienniku zmian). Nazwa: spacje normalizuje trigger, 3–80
  znaków, bez przecinka i znaków sterujących, unikalna po `lower(name)`. Wybrane cele łączone „, ” w istniejącej
  kolumnie `reservations.purpose` (≤ 200 znaków), więc reguły i raporty bez zmian. `vehicles`: `parking_lat`,
  `parking_lng`, `parking_label` (wszystkie albo żadne), zmienia admin; seed i `prod-vehicles.sql`: parking firmy
  w Rzeszowie [Z]. CSP: `frame-src https://www.openstreetmap.org`.
- Dlaczego: stałe miejsce postoju auta firmy to nie dane osobowe ani położenie auta: z Tessie dalej nie zapisujemy
  współrzędnych (Z-14 bez zmian, meta-testy tabel Tesli bez zmian). Ramka bez dotyku, bo na telefonie przeciąganie
  przesuwałoby mapę zamiast strony. Zapis przez sesję użytkownika jak w poleceniu; granicą jest baza (RLS,
  ograniczenia), nie akcja. Przecinek zakazany w nazwie, bo rozdziela cele w jednej kolumnie.
- Koszt / ryzyko: przeglądarka pracownika przy wyborze auta pobiera mapę z openstreetmap.org (adres IP trafia do
  OSM). Lista celów może rosnąć i zawierać wpisy, których autor nie powinien upubliczniać: łagodzi ostrzeżenie pod
  polem i usuwanie przez admina (na razie SQL-em, bez ekranu). Pracownik może dopisać cel przez REST bez rezerwacji;
  autor jest zapisany w `created_by` i w dzienniku. Wpis z „Inne” trafia do celu rezerwacji tak, jak go wpisano
  (bez ujednolicenia z istniejącą pozycją listy).
- Skąd pomysł: funkcja i zakres z polecenia; warianty mapy i „Inne” (ostrzeżenie, moderacja) propozycja AI przyjęta;
  ramka bez dotyku, normalizacja w triggerze i zakaz przecinka propozycja AI.
- Ślad: migracja `20261217122823_d042_reservation_purposes_vehicle_parking`; pgTAP `reservation_purposes_d042`;
  unit `reservations/input` (composePurpose), `security/headers` (frame-src); e2e krok 6a.

### D-041: Rozpoczętą rezerwację tylko skracać; zwolnionej nie da się odebrać
- Data: 2026-12-15 | Faza: 8 (po audycie) | Status: PRZYJĘTA
- Kontekst: przegląd regresji D-040, potwierdzone na lokalnej bazie: 1) w oknie 30 min przed początkiem i w trakcie
  rezerwacji REST dopuszczał wydłużenie (ten sam początek); wydłużenie ustawia nowe `period_set_at`, więc rezerwacja
  przestawała pokrywać minione zdarzenia (pracownik w oknie, admin także na cudzej trwającej) — skutek W-3 inną
  drogą; 2) rezerwacja anulowana w oknie zostawała `booked` (ślad 1 s), ekran pokazywał ją jako aktywną z „Odbieram
  auto”, a `check_out` ją wydawał.
- Rozważane opcje: rozpoznawanie śladu po długości okresu (≤ 1 s) albo osobna kolumna `released_at`.
- Decyzja: w oknie i w trakcie okres można tylko skracać, pracownik i admin (FG008). `cancel_reservation` przy
  skróceniu ustawia `released_at` (bez UPDATE dla ról API); `check_out` odmawia (FG019). Ekran: faza „Zwolniona” bez
  akcji, w historii; „Zakończ rezerwację” od 30 min przed początkiem.
- Dlaczego: najprostsze domknięcie w bazie, w tym samym triggerze i funkcjach; kolumna zamiast długości okresu, bo
  admin może utworzyć bardzo krótką rezerwację (bez progów) i nie powinna ona stać się nieodbieralna.
- Koszt / ryzyko: wydłużenie trwającej rezerwacji wymaga nowej rezerwacji (od końca obecnej); ślad 1 s i słabszy
  test `period_set_at` admina zostają jako znane ograniczenia (SECURITY.md).
- Skąd pomysł: znaleziska przeglądu AI; zakres poprawki mój (polecenie), kolumna `released_at` propozycja AI.
- Ślad: migracja `20261215154402_d041_started_shrink_only_released`; pgTAP `reservations_release_d041`, test D-039
  (admin nie wydłuża rozpoczętej); unit `reservations/status`.

### D-040: Rezerwacja wstecz zabroniona także adminowi; poprawka admina tylko skraca; „rozpoczęta” od −30 min
- Data: 2026-12-15 | Faza: 8 (po audycie) | Status: PRZYJĘTA
- Kontekst: przegląd bezpieczeństwa D-039 (`security-reviewer`) pokazał trzy drogi do tego samego skutku co A-01
  (osoba znika z alertu, alert wskazuje sąsiadów), dwie potwierdzone na lokalnej bazie: W-1 admin przez REST, bez
  komentarza, przenosił cudzą przyszłą rezerwację w przeszłość (admin bez progów, blok D-039 patrzył tylko na stary
  okres); W-2 `admin_amend_reservation` pozwalała przesunąć albo wydłużyć cudzą rezerwację i wstawić ją w lukę przy
  zdarzeniu; W-3 rezerwacja pokrywa zdarzenia od 30 min przed początkiem, a „rozpoczęta” liczyła się od początku:
  tankowanie 9:40 i anulowanie o 9:55 rezerwacji na 10:00 dawało `cancelled`.
- Rozważane opcje: punkty 1–3 bez wariantów (propozycje przeglądu). Punkt 4, reguły a `period_set_at`:
  A) pomijać każdą rezerwację ustawioną po zdarzeniu, także przy osobach powiązanych; B) pomijać tylko przesunięte
  po zdarzeniu (`period_set_at > created_at`); C) osób powiązanych nie zmieniać, oprzeć się na punktach 1–2.
- Decyzja: 1) FG001 (początek najwyżej 15 min wstecz) dla każdej roli API, także admina, przy INSERT i zmianie
  początku okresu; przeszłość tylko przez `admin_amend_reservation`; admin dalej bez progów długości i liczby.
  2) `admin_amend_reservation` tylko skraca (nowy okres w starym) albo anuluje; skrócona rozpoczęta zostaje rozpoczęta.
  3) Rezerwacja jest „rozpoczęta” od początku minus 30 min (tolerancja pokrycia): w tym oknie anulowanie skraca ją
  do `[początek, początek + 1 s)` (status `booked`, `period_set_at` bez zmian), REST jej nie anuluje (FG007) i nie
  przesuwa (FG008). 4) Wariant C: reguły bez zmian.
- Dlaczego: punkty 1–3 zamykają W-1–W-3 w bazie, w jednym triggerze i funkcjach. Wariant A na danych zadania
  zostawiał 9 alertów, ale w 4 (R-02 z 07.11, 2× R-06, R-07) usuwał osobę z następnej rezerwacji (Anna), bo
  zarezerwowała auto po zdarzeniu, co jest typowe. B wymaga migracji uprawnień i zmian w regułach i SQL; po punktach
  1–2 luka jest wąska, więc C teraz, B jako przyszła poprawka.
- Koszt / ryzyko: admin nie wpisze już rezerwacji wstecz przez REST (korekta tylko skróceniem funkcją z komentarzem);
  anulowanie w ostatnich 30 min zostawia jednosekundowy ślad `booked` (limit 5, krótka blokada wcześniejszego wydania
  następnej osobie, FG018); luka z wariantu C (tylko admin, przesunięcie cudzej przyszłej rezerwacji do 15 min przed
  teraz, ślad w dzienniku) opisana w SECURITY.md jako znane ograniczenie. Ś-1, Ś-2, N-1–N-3 z przeglądu: SECURITY.md,
  bez poprawek.
- Skąd pomysł: propozycje przeglądu AI przyjęte (punkty 1–3); punkt 4 propozycja AI, warianty A/B/C po teście
  na danych zadania, wybór C mój.
- Ślad: migracja `20261215151558_d040_reservation_start_window`; pgTAP `reservations_past_protection_d040`
  i `fleet_rls` (admin nie przenosi w przeszłość); API `reservations` (ślad anulowania w oknie); golden bez zmian.

### D-039: Przeszłość rezerwacji niezmienna; anulowanie rozpoczętej skraca ją do teraz (zmiana Z-05)
- Data: 2026-12-15 | Faza: 8 (po audycie) | Status: PRZYJĘTA
- Kontekst: audyt ASVS (A-01, `.private/AUDYT.md`): pracownik anulował własną zakończoną, nieodebraną rezerwację
  (`cancel_reservation` sprawdzało tylko status, ekran miał przycisk w fazie „Nieodebrana”), admin przez REST anulował
  cudzą albo skracał własną. Reguły pomijają anulowane rezerwacje, więc alert z jej okresu (np. R-10 → R-02) wskazywał
  sąsiednie osoby, a admin wychodził spod Z-07. Potwierdzone testem na lokalnym stosie.
- Rozważane opcje: A) zakaz anulowania po końcu + kolumna `cancelled_at` i reguły liczące anulowane po początku;
  B) zakaz zmiany przeszłości w bazie, anulowanie rozpoczętej = skrócenie do teraz, poprawka admina funkcją z komentarzem.
- Decyzja: B. Zakończonej rezerwacji nikt nie anuluje ani nie skraca (FG012 w funkcji, FG006 przez REST, także admin).
  Anulowanie rozpoczętej, nieodebranej skraca koniec do teraz, status zostaje `booked` (auto wolne, reguły widzą miniony
  czas). Przez REST nikt nie anuluje rozpoczętej (FG007) ani nie zmienia minionej części okresu (FG008). Cudzą
  rozpoczętą albo zakończoną rezerwację admin zmienia tylko `admin_amend_reservation()` (okres albo anulowanie,
  komentarz 10–500 znaków w wierszu, więc w dzienniku); własnej ani utworzonej przez siebie dla innej osoby nie zmienia.
  Ekran: bez „Anuluj” po końcu, „Zakończ rezerwację” dla rozpoczętej.
- Dlaczego: przeszłość rezerwacji jest dowodem dla reguł; B nie zmienia reguł ani testu golden, zamyka obie drogi
  (funkcja i REST) w jednym miejscu (trigger przed wyjątkiem admina), a skrócenie zachowuje zwalnianie auta z Z-05.
- Koszt / ryzyko: pomyłkę w przeszłej rezerwacji poprawia tylko inny admin funkcją (bez ekranu w aplikacji, przez
  API albo SQL Editor); admin może nadal anulować cudzą zakończoną rezerwację z komentarzem (ślad w dzienniku, kontrola
  przy przeglądzie zamknięć alertów); rozpoczęta rezerwacja „zakończona” od razu po początku ma co najmniej 1 s.
- Skąd pomysł: znalezisko audytu AI, wariant B mój (polecenie), szczegóły (FG008 dla minionej części okresu przez REST,
  autor rezerwacji jako „własna” w funkcji admina) propozycja AI przyjęta przy wdrożeniu.
- Ślad: migracja `20261215145125_d039_reservation_past_protection`; pgTAP `reservations_past_protection`; API
  `tests/api/past-reservations.test.ts` (atak z audytu); unit `reservations/status`; golden bez zmian (9 alertów).

### D-038: Dane demonstracyjne z zadania na produkcji
- Data: 2026-12-15 | Faza: 8 | Status: PRZYJĘTA
- Kontekst: produkcja nie ma prawdziwych danych firmy, więc rekruterzy nie zobaczą alertów. D-035 nie wpuszcza
  na produkcję atrapy Tessie, bo wprowadziłaby fikcyjne dane do prawdziwej bazy.
- Rozważane opcje: A) produkcja bez danych (alerty tylko lokalnie); B) seed przez `db push --include-seed` (włącza
  rejestrację e-mailem, zakazane); C) osobny skrypt do SQL Editora, jawnie oznaczony, ze skryptem usuwającym.
- Decyzja: C. `supabase/prod-demo-data.sql` wgrywa ręcznie właściciel bazy, `supabase/prod-demo-data-remove.sql`
  usuwa dane demo. Konta `@przyklad.invalid` z dopiskiem „(demo)” nie mają hasła ani tożsamości, są zablokowane
  w Auth i wyłączone w aplikacji. Skrypt jest idempotentny i przerywa się bez zmian przy kolizji z prawdziwymi danymi.
- Dlaczego: rekruterzy widzą alerty bez prawdziwych danych firmy; to wyjątek od zasady z D-035: dane są fikcyjne
  jawnie (oznaczone, ze stałymi identyfikatorami) i można je w całości usunąć.
- Koszt / ryzyko: wgranie i usunięcie zostają na stałe w dzienniku zmian; alerty demo dotyczą prawdziwych aut
  (Octavia, Tesla); prawdziwe dane z listopada 2026 na tych autach zmienią liczbę alertów (inna niż 9).
- Skąd pomysł: mój (polecenie), szczegóły zabezpieczeń kont: propozycja AI przyjęta.
- Ślad: commit 23d6a29; README „Dane demonstracyjne na produkcji”; RUNBOOK „Dane demonstracyjne”; sprawdzone lokalnie
  na pustej bazie (9 alertów, ponownie 0; usunięcie zostawia prawdziwe konta i zaproszenia).

### D-037: R-10 „zdarzenie w rezerwacji bez wydania”
- Data: 2026-12-14 | Faza: 8 | Status: PRZYJĘTA
- Kontekst: po D-036 (A2) zostawała luka: admin zakłada rezerwację dla innej osoby i jeździ w jej okresie bez wydania;
  zdarzenia z auta pokrywa ta rezerwacja, więc R-02, R-06 i R-07 milczą i nie ma żadnego alertu.
- Rozważane opcje: A) jeden alert na zdarzenie (jak R-06, R-07); B) jeden alert na rezerwację, klucz z ostatnim
  zdarzeniem (jak R-01); osobno: ładowanie na ładowarce firmowej jako zdarzenie albo nie.
- Decyzja: B, bez ładowarki firmowej. Warunek: rezerwacja ze statusem `booked` (statusy ustawiają tylko funkcje bazy),
  koniec + 30 min już minął (odbiór możliwy do końca rezerwacji), pokrycie jak w `coverage.ts`; zdarzenie pokryte też
  rezerwacją z wydaniem nie daje alertu. Osoby powiązane: osoba z rezerwacji i autor (`reservationPeople`).
  Kod `EVENT_IN_RESERVATION_NOT_CHECKED_OUT`, numer R-10 (zarezerwowany na statystykę spalania, pominiętą w D-018).
- Dlaczego: wyjazd bez wydania to zwykle kilka przejazdów, ładowanie i tankowanie, więc alert na zdarzenie zalałby
  listę; nieodebrane auto stoi w firmie, więc ładowanie firmowe jest stanem oczekiwanym. Status zamiast rekordu
  wydania: wydania wczytujemy od początku zakresu reguł, więc rezerwacja sprzed zakresu wyglądałaby na niewydaną.
- Koszt / ryzyko: alert także przy zapomnianym kliknięciu „Odbierz” (błąd danych, nie nadużycie; tekst alertu podaje
  to jako pierwsze wyjaśnienie); jazda autem spalinowym bez tankowania w cudzej rezerwacji nadal trafia tylko do R-04
  bez autora tej rezerwacji. Bez migracji (fakty silnika mają już status, autora i typ ładowarki).
- Skąd pomysł: propozycja AI (specyfikacja z /nowa-regula), zaakceptowana z obiema decyzjami.
- Ślad: `lib/rules/r10-event-without-checkout.ts`; testy `tests/unit/rules/r10-event-without-checkout.test.ts`
  (12, najpierw czerwone), API `rules-engine` (R-10 na bazie, zapis przez `record_alerts`); golden: 9 alertów bez zmian.

### D-036: F8: zaproszenia w aplikacji, decyzje po przeglądzie bezpieczeństwa całej aplikacji, prywatność
- Data: 2026-12-14 | Faza: 8 | Status: PRZYJĘTA
- Kontekst: ostatnia faza przed oddaniem (plan §15): macierz wymagań, ekran zaproszeń z rolą dla kont rekruterów,
  przegląd na telefonie, `security-reviewer` na całą aplikację (0 krytycznych i wysokich; ustalenia 1–4) oraz brak
  informacji dla pracowników (kadry: „pracownicy muszą o tym wiedzieć”).
- Decyzje:
  - ekran `/uzytkownicy` (admin): zaproszenia z rolą, unieważnienie, zmiana roli i wyłączenie konta przez istniejące
    funkcje bazy; domeny tylko do odczytu (D-030);
  - ustalenie 1 (średnie): konto startowe (wykorzystane zaproszenie `bootstrap`) chronione: `admin_set_role`
    i `admin_set_active` odrzucają je jako cel (42501); zmienia je tylko właściciel bazy. Odrzucone: zmiany wszystkich
    adminów tylko przez właściciela (zbyt sztywne w codziennej pracy);
  - ustalenie 2 (średnie): autor rezerwacji utworzonej dla innej osoby jest osobą powiązaną z alertem (R-01–R-09),
    więc nie zamknie go sam; `service_role` czyta `reservations.created_by`. Reguła „zdarzenie w rezerwacji bez
    wydania” nie jest wdrożona (ryzyko szczątkowe w SECURITY.md);
  - ustalenie 3 (niskie): dane Tesli nadpisywalne kluczem secret bez śladu w dzienniku: tylko opis w SECURITY.md
    (kopia danych z auta, do ponownego pobrania z Tessie);
  - ustalenie 4 (niskie): nagłówki `frame-ancestors 'none'`, `X-Frame-Options`, `nosniff`, `Referrer-Policy`,
    `Permissions-Policy`; bez `script-src` z nonce i bez `form-action` (logowanie bez JS);
  - strona `/prywatnosc` (publiczna): co zbieramy, po co, kto widzi, jak długo, prawa; okresy przechowywania opisane
    ogólnie, dokładne ustala polityka firmy [Z];
  - cele dotyku ≥ 44 px; polska strona 404 i błędu; „mile widziane” (podsumowanie AI, statystyki na osobę) zostają
    pominięte (D-018, analiza §7); D-006, D-007, D-008, D-009, D-011 oznaczone jako przyjęte (są wdrożone).
- Dlaczego: rekruterzy dostaną konto admina i będą atakować na żywo: nie mogą odciąć właściciela ani zamknąć alertu
  po jeździe w cudzej rezerwacji; nagłówki to mała zmiana z testem; RODO wymaga informacji dla pracowników.
- Koszt / ryzyko: dwie migracje przed `git push` (bez migracji `created_by` reguły na produkcji kończą się 42501);
  admin poza kontem startowym nadal może zdegradować innego admina; więcej osób powiązanych przy rezerwacjach
  tworzonych przez admina (np. serwis).
- Skąd pomysł: ustalenia `security-reviewer` (propozycje AI); wybór wariantów mój.
- Ślad: migracje `f8_protect_bootstrap_admin`, `f8_rules_reservation_created_by`; testy pgTAP
  `bootstrap_admin_protection`, `meta_security`; unit `rules/people`, `security/headers`,
  `security/secrets-server-only`; API `rules-engine`; e2e 13d i nagłówki; README, SECURITY.md, RUNBOOK „Wdrożenie F8”.

### D-035: Synchronizacja z Tessie (F7): okno, identyfikatory, licznik, produkcja bez Tesli
- Data: 2026-12-14 | Faza: 7 | Status: PRZYJĘTA
- Kontekst: wymagania Tessie (klient HTTP, atrapa, cron, upsert, bez współrzędnych, licznik z `/state`); Tessie zwraca
  `id` jako liczbę, nie ma flagi ładowarki firmowej i nie podaje jednostki licznika w `/state`; firma nie ma Tesli
  w Tessie; darmowy Supabase usypia po 7 dniach bez aktywności.
- Decyzja:
  - okno synchronizacji 120 dni (horyzont reguł), upsert po `external_id` = `tessie-drive-<id>` / `tessie-charge-<id>`;
    seed i atrapa mają te same identyfikatory; zapis tylko przez `record_tessie_sync()` kluczem secret, historia
    `sync_runs` dla admina;
  - ładowarka firmowa z promienia od firmy (`TESSIE_COMPANY_LOCATION`), współrzędne nie są zapisywane; koszt w PLN [Z];
  - jednostka licznika z `TESSIE_ODOMETER_UNIT`, w trybie `real` obowiązkowa (przegląd F7, M3), atrapa: mile;
  - produkcja: `TESSIE_MODE` puste, atrapa zablokowana (Z-11), demo synchronizacji lokalnie; cron codziennie robi lekkie
    zapytanie do bazy (podtrzymanie projektu), także przy wyłączonej synchronizacji;
  - L2 (dwie synchronizacje naraz) i kotwica dziennika poza bazą: świadome ograniczenia w SECURITY.md.
- Dlaczego: idempotentny zapis i szerokie okno nie gubią danych przy pominiętym cronie; brak wartości domyślnej
  jednostki zapobiega odczytowi ×1,6, który zablokowałby łańcuch licznika; atrapa na produkcji wprowadziłaby fikcyjne
  dane i alerty do prawdziwej bazy.
- Koszt / ryzyko: produkcja nie pokazuje danych Tesli do czasu prawdziwego tokenu; kotwica przejazdów przesuwa się,
  gdy Tessie pominie przejazd; kotwica dziennika poza bazą nadal niewdrożona.
- Skąd pomysł: propozycja AI zmieniona (jednostka z konfiguracji, produkcja bez atrapy, podtrzymanie bazy przez cron).
- Ślad: migracje `f7_tessie_sync`, `f7_review_fixes`; `lib/tessie`; testy `tests/unit/tessie`, `tessie_sync.test.sql`,
  `tests/api/tessie-sync.test.ts`, e2e krok 13c; README „Tesla i Tessie (F7)”; RUNBOOK „Wdrożenie F7”.

### D-034: R-09 „zwrot po czasie” i pokrycie przedziałem użycia do następnej rezerwacji
- Data: 2026-12-14 | Faza: 6 | Status: PRZYJĘTA
- Kontekst: przegląd bezpieczeństwa F5–F6 (W-1): auto niezwrócone w systemie pokrywało zdarzenia bez końca, więc
  prywatny przejazd, ładowanie albo tankowanie przy spóźnionym zwrocie nie dawał alertu.
- Decyzja:
  - przedział użycia (wydanie–zwrot) pokrywa zdarzenia najwyżej do początku następnej nieanulowanej rezerwacji auta;
  - okres rezerwacji (±30 min) nie pokrywa zdarzenia, gdy auto jest wtedy wydane w innej rezerwacji (następna
    osoba nie mogła go odebrać, FG014): zdarzenie w nakładaniu zostaje bez przypisania (alert); zaproponowane
    przez AI w trakcie wdrożenia, zaakceptowane 2026-12-14;
  - R-09: alert przy zwrocie ponad 30 min po końcu rezerwacji, przy aucie bez zwrotu ponad 30 min po końcu
    (osobny klucz) i zawsze przy zwrocie wpisanym przez inną osobę (admin); ta osoba jest powiązana (Z-07);
    alert wymienia tankowania, przejazdy i ładowania od końca rezerwacji;
  - klucz secret czyta `vehicle_usages.checked_in_by` (bez powodu zwrotu).
  - zwrot przez admina (`admin_check_in`) ma ekran „Auta wydane” (`/zwroty`, link z „Alerty”) i uruchamia reguły
    po zapisie, jak zwykły zwrot.
- Dlaczego: zamyka W-1 bez przypisywania zdarzeń osobie, która auta nie miała.
- Koszt / ryzyko: więcej alertów przy przedłużonych wyjazdach bez przesunięcia rezerwacji.
- Ślad: migracje `f6_coverage_until_next_reservation`, `f6_rules_checked_in_by`; `lib/rules/r09-late-return.ts`.

### D-033: F5–F6: import i eksport CSV, silnik reguł, alerty (decyzje do akceptacji)
- Data: 2026-12-14 | Faza: 5–6 | Status: PRZYJĘTA (2026-12-14)
- Kontekst: F5 (import i eksport CSV) i F6 (reguły R-01–R-08, alerty, golden) według planu i analizy §4; drobne
  decyzje podjęte w trakcie, do zatwierdzenia.
- Decyzje:
  - import: klucz naturalny transakcji (auto, karta, chwila, litry, kwota; bez stacji i podpisu, które operator
    zapisuje różnie); skrót pliku NIE jest unikalny (plan: UNIQUE): ponowne wgranie jest dozwolone, raport ostrzega
    „plik już wgrany”, a duplikaty blokuje klucz naturalny; poprawiony plik po odrzuceniu wierszy można wgrać od razu;
  - import: data bez strefy czasowej odrzucona (nie zgadujemy), karta nieznana albo innego auta importowana (R-08),
    błędy bez treści wiersza (tylko pole i powód z numerem linii);
  - reguły zapisuje serwer kluczem secret przez `record_alerts()` (EXECUTE tylko `service_role`, kontrola roli
    z tokenu); `service_role` czyta tylko kolumny potrzebne regułom; admin uruchamia reguły przyciskiem, ale nie
    zapisuje alertów sesją (Z-07);
  - R-01 i R-03 w miesiącach kalendarzowych; R-01: próg 5 l [Z], bak ×1,1, spalanie norma + 1,0 (scenariusz A),
    bilans liczony zachłannie (równy LP, `scripts/analysis/check_tank_greedy.py`), najkrótsze okno z nadwyżką;
    klucz alertu z ostatnią transakcją (nowa transakcja w miesiącu = nowy alert);
  - R-05: jeden alert na użycie (oba odczyty), R-06 i R-07: alert na przejazd i ładowanie; R-08 wdrożona (analiza
    §4), choć dane zadania jej nie wywołują;
  - pokrycie zdarzenia: okres ±30 min albo rzeczywisty przedział wydanie–zwrot (SECURITY.md I3), zawsze z
    `period_set_at` wcześniejszym niż zdarzenie;
  - osoby powiązane: rezerwacje w okresie alertu (R-01, R-03), ostatnia przed i następna po zdarzeniu bez rezerwacji
    (R-02, R-06, R-07), zwrot przed i wydanie po luce (R-04), autor wpisu (R-05);
  - seed: osoby z arkusza jako fikcyjne konta bez hasła (`*@przyklad.invalid`), rezerwacje utworzone dzień przed
    startem; te same identyfikatory co fixture golden (test API porównuje oba);
  - zakres reguł: bieżący miesiąc i trzy poprzednie; reguły po imporcie, po zwrocie auta (`after()`) i przyciskiem.
- Dlaczego: każda z tych decyzji wynika z analizy (§4, Z-06, Z-07, Z-13) albo zamyka lukę wskazaną w przeglądzie F4.
- Koszt / ryzyko: klucz secret w Vercel (SECURITY.md, Z-10); alert R-01 nie aktualizuje się po zmianie odczytów.
- Skąd pomysł: propozycje AI w trakcie F5–F6.
- Ślad: commity F5–F6, `tests/golden`, `supabase/tests/database/{fuel_import,alerts_recording,coverage_usage}.test.sql`.

### D-032: Poprawki po przeglądzie bezpieczeństwa F4; zasada pokrycia zdarzenia rezerwacją
- Data: 2026-12-13 | Faza: 4 | Status: PRZYJĘTA
- Kontekst: przegląd `security-reviewer` po F4 (W1–W3, D1–D3, I1–I3) i test e2e ekranów (sesja lokalnego
  użytkownika, wysyłka formularzy jak przeglądarka bez JS). Polecenie: W1, W2, D1 jedną migracją, najpierw
  czerwone testy; W3 jako decyzja; D2, D3 przy okazji; I1–I3 do SECURITY.md.
- Decyzje:
  - W3 (zasada pokrycia, obowiązuje reguły F6 i przypisanie zdarzeń F5–F7): **tolerancja ±30 min dotyczy okresu
    rezerwacji, ale rezerwacja pokrywa zdarzenie tylko, gdy `period_set_at` jest wcześniejsze niż zdarzenie**
    (ściśle, bez tolerancji). Rezerwacja dopisana po tankowaniu, nawet w tolerancji wstecz 15 min, go nie pokrywa.
    Sprawdzone na danych zadania (`lib/rules/coverage.ts`): 10.11 07:50 pokryte przez rezerwację 08:00–17:00 (bez
    alertu, jak w analizie), 07.11 10:15 i 13.11 21:10 niepokryte. Warunek dla golden (F6): arkusz nie podaje chwili
    utworzenia rezerwacji, przyjmujemy, że każda powstała przed swoim początkiem (w teście: dzień wcześniej) [Z].
    Gdyby rezerwację z 10.11 utworzono po 07:50, alert byłby słuszny;
  - W1: `admin_check_in(rezerwacja, km, powód)`: aktywny admin zwraca cudzą wydaną rezerwację (konto wyłączone,
    brak zwrotu), powód 10–500 znaków w `vehicle_usages.admin_check_in_reason` (dziennik z autorem), ta sama logika
    licznika i skracania co `check_in`; nie własną rezerwację. Ekran admina w F8, do tego czasu przez API;
  - W2: wydanie przed początkiem odrzucone (FG018), gdy auto ma cudzą nieodebraną rezerwację w tym czasie.
    Rezerwacja zwrócona nie blokuje (auto wróciło), także gdy zwrot przed początkiem zostawił minutę okresu;
  - D1: trigger progów i statusów pomija tylko właściciela bazy (`postgres`, lokalnie `supabase_admin`); każda inna
    rola z prawem zapisu jest kontrolowana. Test: `service_role` z nadanym w teście zapisem dostaje FG001 i FG005;
  - D2: osobny kod FG025 (odczyt wyższy niż późniejszy); komunikat FG021 odsyła do admina, gdy licznik w aucie
    naprawdę tyle pokazuje;
  - D3: testy: kilka wierszy w jednym zapisie ponad limit (FG004, całość wycofana), skrócenie i wydłużenie własnej
    rezerwacji przez REST (`period_set_at`), zwrot z wyłączonego konta, admin na cudzej rezerwacji (P0002);
  - e2e znalazł trzy błędy UI, poprawione: id z bazy walidowane `z.guid()` (Postgres nie sprawdza wersji UUID, auta
    z seeda wywracały `/rezerwuj`; seed ma teraz UUID v4); id rezerwacji w ukrytym polu zamiast `.bind()` w
    komponencie klienta (wysyłka bez JS z błędem wisiała); komunikat licznika po polsku zamiast „Invalid input”;
  - `supabase/prod-vehicles.sql`: auta do ręcznego uruchomienia w panelu: Octavia z kartą …4417 i Tesla z zadania
    oraz dwa pozostałe spalinowe z tymi samymi wymyślonymi danymi co seed, oznaczone [Z] (decyzja użytkownika;
    admin poprawia je po poznaniu danych firmy);
  - kolejność wdrożenia: najpierw `db push` na produkcję, potem `git push` (CLAUDE.md, `docs/RUNBOOK.md`); powód:
    wypchnięcie F4 wdrożyło aplikację na Vercel przed migracjami F4;
  - test e2e ekranów w repo: `scripts/e2e.mjs` (`pnpm test:e2e`), SQL przez psql w kontenerze lokalnej bazy.
- Wyniki: `pnpm test` 161/161, `pnpm test:db` 411/411 (nowy `reservations_review_fixes`, 29 asercji; przed migracją
  25/28 czerwonych, potem mutacje W2 i D1 wywracają 5 testów), `pnpm test:api` 41/41, e2e 25/25 (trzy przebiegi
  bez błędów), lint, typecheck.
- Koszt / ryzyko: admin może zwrócić auto za kogoś (ślad w dzienniku, powód); W2 może zatrzymać wcześniejszy odbiór,
  gdy poprzednia osoba nie odebrała auta (odbiór od początku własnej rezerwacji albo anulowanie przez tamtą osobę).
- Skąd pomysł: przegląd bezpieczeństwa (propozycje AI), decyzja W3 i zakres poprawek: użytkownik.
- Ślad: `supabase/migrations/20261213202908_f4_review_fixes.sql`, `supabase/tests/database/reservations_review_fixes.test.sql`,
  `tests/api/reservations.test.ts`, `lib/rules/coverage.ts`, `tests/unit/rules/coverage.test.ts`, SECURITY.md.

### D-031: Rezerwacje, wydanie i zwrot, licznik, czas, ekrany (F4)
- Data: 2026-12-13 | Faza: 4 | Status: PRZYJĘTA (zaakceptowana 2026-12-13; poprawki po przeglądzie w D-032)
- Kontekst: wymagania 3, 4, 8, 13; progi [Z] odłożone w D-020 i D-030; plan F4-1…F4-3; Z-04, Z-05, Z-06.
- Decyzje:
  - 1) `lib/time` na `Intl` bez biblioteki: Luxon i date-fns-tz po cichu przesuwają godzinę nieistniejącą
    i wybierają jeden wariant powtórzonej. Godzinę **nieistniejącą i powtórzoną odrzucamy** z komunikatem;
    czas trwania „2 h” to rzeczywiste godziny, limit „14 dni” liczony w dobach lokalnych (jak w bazie);
  - 2) progi [Z] dla zapisów pracownika przez API (trigger przed polityką, wykrywa `current_user = 'authenticated'`,
    więc funkcje `SECURITY DEFINER` i właściciel go omijają): wstecz 15 min, 15 min–14 dni lokalnych, 5 aktywnych
    rezerwacji (blokada doradcza na osobę); admin bez progów (korekty, serwis). Statusy `in_use`/`returned` tylko
    funkcjami, przez API tylko `booked → cancelled` (także admin); jedno auto wydane naraz (indeks częściowy);
  - 3) `check_out` (od 15 min przed początkiem do końca, licznik obowiązkowy dla spalinowych), `check_in`
    (wcześniejszy zwrot skraca okres; przed początkiem do minuty; spóźniony nie wydłuża), `cancel_reservation`
    (także rozpoczętej, nieodebranej), `void_odometer_reading` (admin, powód, nie własny odczyt);
  - 4) licznik: trigger z blokadą auta, bez cofania względem wcześniejszych i późniejszych odczytów, 1000 km na
    rozpoczętą dobę, bez przyszłości; łańcuch z odczytów źródła wiarygodnego (spalinowe: ręczne, Tesla: API). Wpis
    ręczny w Tesli tylko do porównania (R-05): inaczej zaniżony wpis (19.11: 12 760) zablokowałby późniejsze dane
    z auta (13 088). Odczyt niezmienny także dla właściciela; DELETE bez uprawnień dla ról API (sprzątanie testów);
  - 5) skrócenie okresu nie zmienia `period_set_at` (rozwinięcie W1 z D-030; inaczej tankowanie w trasie wypadłoby
    z pokrycia po wcześniejszym zwrocie);
  - 6) kody błędów `FGnnn` w bazie, aplikacja mapuje je na stałe komunikaty (bez cudzych danych, np. stanu licznika);
  - 7) R-04 jako pierwsza czysta reguła z rejestrem (`lib/rules`); tylko auta spalinowe; zapis alertów w F6;
  - 8) wygląd: ciemny motyw (tokeny OKLCH w `@theme`, jeden akcent indygo, trzy kolory stanu), Geist przez
    `next/font`, własne komponenty bez shadcn/ui (kilka prostych elementów, zero nowych zależności), dolna nawigacja
    na telefonie, cele dotyku ≥ 44 px, natywne pola daty i godziny;
  - 9) ścieżka rezerwacji: start aplikacji = formularz, domyślnie „Teraz” i 2 h, podpowiedzi celu z własnej historii;
    3 dotknięcia (auto, cel, „Zarezerwuj”), z innym terminem 5–6; po zapisie ekran rezerwacji z odbiorem auta;
  - 10) seed: 4 auta (Octavia i Tesla z zadania, dwa spalinowe przykładowe [Z]); testy pgTAP niezależne od seeda.
- Wyniki: `pnpm test` 130/130 (macierz DST, wejście formularza, zajętość, R-04: dane zadania → jeden alert 330 km),
  `pnpm test:db` 382/382 (nowy plik `reservations_usage`, 71 asercji; najpierw czerwony 65/71), `pnpm test:api` 37/37
  (nowy `reservations.test.ts`, 12 przypadków), lint, typecheck, `pnpm build`. Mutacje (bez reguły skracania
  `period_set_at`, limit doby 10⁷ km, tolerancja wstecz 100 lat, ciche przesunięcie godziny nieistniejącej
  i powtórzonej) wywracają testy. Trzy testy F3 odrzucają teraz kodem triggera (FG001, FG005) zamiast 42501.
- Koszt / ryzyko: progi [Z] trzeba potwierdzić z firmą; admin bez progów (zaufany, w dzienniku); auto niezwrócone
  blokuje kolejne wydanie do interwencji admina (bez ekranu admina do F8); ścieżka ≤ 30 s policzona w dotknięciach,
  nie zmierzona na telefonie.
- Skąd pomysł: plan F4 i polecenie „decyduj sam”; szczegóły propozycja AI.
- Ślad: commity F4, `supabase/migrations/20261213175148_*`, `supabase/tests/database/reservations_usage.test.sql`,
  `tests/api/reservations.test.ts`, `lib/time`, `lib/reservations`, `lib/rules`, `app/(app)`.

### D-030: Fundament bezpieczeństwa (F3): role, zaproszenia, dziennik, RLS, CI
- Data: 2026-12-13 | Faza: 3 | Status: PRZYJĘTA
- Kontekst: wymagania 2, 7, 8, 10; analiza §5–§6; otwarte sprawy W2, D2, `is_active` i D3 (wariant C) z D-026 oraz I1 z D-029.
- Decyzje:
  - 1) job `db` w CI jako pierwszy krok: lokalny Supabase (db, auth, rest, kong), `test:db`, `test:api`, atrapy danych Google;
  - 2) członkostwo (`profiles.is_active`) i rola powstają raz, w triggerze na `auth.users`, z zaproszenia (pierwszeństwo)
    albo domeny, i są związane z `user_id`; nic nie czyta uprawnień z bieżącego e-maila (W2). Trigger powtarza warunki
    hooka, więc konto utworzone z jego pominięciem nie dostaje roli (przegląd W2). Konta sprzed F3: backfill z ważnością
    zaproszenia w chwili rejestracji;
  - 3) zaproszenia (D2): zapis przez API tylko `admin_invite` i `admin_revoke_invitation`; jedno otwarte zaproszenie
    na adres (indeks częściowy); `invited_by` puste tylko przy `bootstrap = true` i roli admin (pierwszy admin, D-029 pkt 8);
    ważność 1–30 dni; adres z kontem odrzucany; hook odrzuca unieważnione;
  - 4) domeny zmienia tylko właściciel bazy (odstępstwo od D-026 A, README „Zmiany względem analizy”);
  - 5) `admin_set_role` i `admin_set_active`: aktywny admin, nie na sobie, zawsze zostaje aktywny admin (blokada wierszy
    adminów i ponowna kontrola); `has_role` wymaga aktywnego konta;
  - 6) dziennik: trigger `SECURITY DEFINER`, łańcuch hashy z głową w `private.audit_chain_head` (FOR UPDATE szereguje
    dopisywanie), blokady UPDATE/DELETE/TRUNCATE także dla właściciela, TRUNCATE tabel audytowanych zablokowany,
    `verify_audit_chain()` dla admina; audyt obejmuje też profile, domeny, auta, karty i osoby powiązane z alertem;
  - 7) domyślne uprawnienia Supabase w `public` cofnięte (tabele, sekwencje, funkcje); `service_role` bez zapisu list
    dostępu, ról, profili i dziennika, bez uprawnień do tabel floty do F6/F7; `authenticated` bez USAGE na `private`
    (polityki i tak wołają funkcje); meta-testy także dla uprawnień kolumnowych (przegląd D4);
  - 8) schemat floty z analizy §6 bez `fuel_imports` (F5) i `sync_runs` (F7); progi [Z], wydanie i zwrot w F4 (D-020);
    pracownik zmienia tylko swoje przyszłe rezerwacje i nie przesuwa ich na okres, który już się zaczął; `period_set_at`
    (chwila ustawienia okresu) zamiast `created_at` w regułach (przegląd W1, README); bez rezerwacji wyłączonego auta;
    księgowość tylko czyta (także profile, bez rezerwowania); nikt nie usuwa rezerwacji, aut ani alertów;
  - 9) I1: w CLI 3.6 żadna z 7 zmiennych (`SUPABASE_DB_URL`, `_POSTGRES_URL`, `_ENV`, `_PROJECT_ID`, `_PROFILE`,
    `_REMOTE`, `_WORKDIR`) nie zmienia celu poleceń bez flag; `--remote=<url>` wygrywa z `SUPABASE_DB_URL`;
    `SUPABASE_PROJECT_ID` wskazuje projekt dla gołego `--remote` (łapie go `deny`). `SUPABASE_LINKED` niesprawdzane
    (ryzyko trafienia w produkcję).
- Wyniki: `pnpm test:db` 311/311 (6 plików), `pnpm test:api` 25/25, od zera w konfiguracji CI; mutacje (tabela bez RLS,
  zapis roli, `has_role` bez `is_active`, brak blokady dziennika, rola z e-maila, brak EXCLUDE, `created_at` od klienta,
  osoba w zajętości, poprawki z przeglądu) wywracają testy. Testy wykryły dwa błędy: CHECK zamknięcia alertu
  przepuszczający NULL oraz `UPDATE` bez `WHERE` w triggerze audytu (odrzucany przez `safeupdate` w PostgREST).
- Przegląd (security-reviewer, `7b6ea93..70920b0`; decyzje moje): bez krytycznych. W1 (przesunięcie rezerwacji
  w przeszłość), W2 (przyjęcie konta bez warunków hooka), D4, D5 (wyłączone auto), D8 (TRUNCATE) poprawione
  z czerwonymi testami; D1 (właściciel przeliczy łańcuch: kotwica poza bazą z cronem F7), D2 (drugie konto admina przy
  zasadzie dwóch par oczu), D3 (klucz secret przejmuje konta przez Auth Admin API), D6 (konto bez członkostwa),
  D7 (opis Z-03) opisane w SECURITY.md. Odnotowane, bez zmian: akcje w CI przypięte tagami, nie SHA.
- Koszt / ryzyko: jedna migracja na role i dziennik (duża, ale kolejność jest wymuszona); poprawki jako osobne migracje
  zamiast edycji zacommitowanych; `audit_log` rośnie lokalnie przy każdym `test:api` (wpisów nie da się usunąć).
- Skąd pomysł: plan F3 i przegląd D-026; projekt szczegółów propozycja AI; odstępstwo 4 i decyzje z przeglądu moje.
- Ślad: commity `c6d31db`…`9af8085`, `supabase/migrations/20261213*.sql`, `supabase/tests/database/*`,
  `tests/api/permissions.test.ts`, `.github/workflows/ci.yml`, SECURITY.md, README.

### D-029: Wdrożenie szkieletu (F2-3): Supabase, Vercel, klient Google prod
- Data: 2026-12-13 | Faza: 2 | Status: PRZYJĘTA
- Kontekst: D-006 (szkielet na produkcji), W3 z D-026, I1 i E z D-027, D-022 (Node), D-011 (klucze).
- Decyzje:
  - 1) Supabase CLI 3.6 celuje w produkcję tylko flagą `--remote` (domyślnie lokalnie), więc reguła D-016
    `db reset --linked` nie chroniła produkcji: po `link` `db reset --remote` skasowałby bazę i wykonał seed
    (`allow_email_signup = true`). `deny` dla `db reset … --remote` i `config push` (wysłałby `site_url` 127.0.0.1
    i włączony e-mail z `config.jsonc`), `ask` dla `test db --remote` (`db query --remote` najpierw w `ask`, po
    przeglądzie w `deny`, zob. W3). Test na `--help`:
    czerwony (przechodzi), potem zielony (blokada). W trybie auto `ask` nie zatrzymał poleceń (`git push --help`
    przeszedł), więc realną blokadą jest tylko `deny`; zapis na produkcji tylko po zgodzie w rozmowie (CLAUDE.md);
  - 2) zakresy Google: Supabase wysyła `scope=email profile` (sprawdzone na `/authorize`); w Google zarejestrowane
    `openid`, `userinfo.email`, `userinfo.profile`; bez `scopes` w kodzie, bo zmiana mogłaby zmienić kształt
    `user_metadata`, na którym opiera się D-028;
  - 3) bez `SUPABASE_SECRET_KEY` na Vercelu, dopóki kod go nie używa (dojdzie z `lib/supabase/admin.ts`);
  - 4) region: projekt powstał w `eu-west-1` (Irlandia), a nie w planowanym `eu-central-1`. Wariant A: zostaje
    (oba w UE, różnica opóźnienia pomijalna), funkcje Vercela w `dub1` przez `vercel.json`. Ustawienie regionu w panelu
    i redeploy dawały nadal `iad1` (`x-vercel-id`), a plik w repo działa przy każdym wdrożeniu;
  - 5) pnpm przez corepack (`ENABLE_EXPERIMENTAL_COREPACK=1`, build: „using pnpm v12.29.0”); Node w panelu 24.x,
    zgodnie z `engines` (panel pokazywał domyślnie 26.x);
  - 6) Auth produkcji ustawiany w panelu, nie przez `config push`: tylko Google (klient `fleet-guard-prod`,
    jedyny redirect URI to callback Supabase, bez JS origins, tryb Testing z listą testerów), e-mail, telefon
    i konta anonimowe wyłączone, rejestracja włączona (pierwsze logowanie z zaproszenia), `site_url` dokładnie
    równy adresowi aplikacji (I1), jedna ścieżka powrotu `/auth/callback`, hook `before_user_created`.
    `NEXT_PUBLIC_SITE_URL` tylko w Production;
  - 7) W3 w trzech częściach: `pnpm test:api` (lokalnie: obca domena 403 z komunikatem hooka i bez konta,
    dozwolona 200), `pnpm check:prod-auth` (publiczne API produkcji, bez sekretów), SQL `--read-only` (flaga,
    EXECUTE na hooku, md5 zgodne z lokalnym);
  - 8) pierwszy admin przez zaproszenie dopisane SQL-em (`invited_by` puste, ważne 7 dni); rola zadziała od F3.
- Wyniki (2026-12-13):
  - `test:api` 2/2; mutacje hooka (przepuść wszystkich / odrzuć wszystkich) wywracają po jednym przypadku;
  - `check:prod-auth` 12/12 (po W5): tylko `google`, SAML wyłączone, bez autopotwierdzania e-maila, schemat `private`
    odrzucany przez Data API (406, PGRST106), e-mail odrzucony z `email_provider_disabled` (HTTP 400), 302 do Google
    z `redirect_uri` projektu i `client_id` klienta `fleet-guard-prod`, `/login` 200; zły `client_id` daje FAIL;
  - produkcja (`scripts/prod-db-checks.sql`, 6/6): `allow_email_signup = false`, EXECUTE na hooku poza
    właścicielem tylko `supabase_auth_admin`, md5 hooka jak lokalnie (także po włączeniu hooka w panelu), 0 tabel
    `public` bez RLS, pusta publikacja Realtime, 0 publicznych bucketów;
  - region funkcji `dub1`; HSTS z `preload`; ciasteczka weryfikatora PKCE: `Secure; HttpOnly; SameSite=lax`;
  - logowanie: konto zaproszone zalogowane; drugie konto (tester Google bez zaproszenia) dostało „Brak dostępu”,
    czyli hook działa na produkcji; ciasteczka sesji `sb-…-auth-token.0/.1`: HttpOnly, Secure, SameSite=Lax;
  - po logowaniu w przeglądarce zostały dwa ciasteczka `…-flow-<hash>-code-verifier` (biblioteka ich nie usuwa
    po wymianie kodu); bezużyteczne bez kodu i HttpOnly, od W4 żyją najwyżej 14 dni;
  - klucze legacy `anon`/`service_role` wyłączone w panelu; wymuszanie SSL bazy było wyłączone, włączone po przeglądzie
    (`ssl-enforcement get`: `database: true`); Deployment Protection podglądów potwierdzone; projekt przemianowany
    na `fleet-guard`;
  - po wdrożeniu W4: ciasteczka PKCE na produkcji z `Max-Age=1209600`, `check:prod-auth` 12/12.
- Koszt / ryzyko: konfiguracja Auth produkcji jest poza repo (lista w SECURITY.md; `check:prod-auth` wykrywa tylko część zmian:
  providery i rejestrację, ale nie hook, `site_url` ani listę przekierowań);
  ekran zgody pokazuje domenę `supabase.co`; logują się tylko testerzy Google (rekruterzy: decyzja przy D-010);
  darmowy Supabase usypia projekt po 7 dniach bez ruchu.
- Skąd pomysł: ustalenia 1, 2 i rozjazd regionu wykrył AI; decyzje 1–5, wariant A, `deny` dla `config push`
  i `vercel.json` moje.
- Przegląd (security-reviewer, `276dc08..620dfb9`; decyzje moje):
  - W1 (sprawdzone: `pnpm exec supabase --debug db reset --remote` omija `deny`): wzorce poleceń nie są granicą.
    Poświadczenia produkcji nie zostają na maszynie: po wdrożeniu `supabase logout` i `unlink`, logowanie CLI tylko
    na czas wdrożenia. Hook `PreToolUse` odrzucony (jak w D-016);
  - W2: `--include-seed*` łapie też `--include-seed=true` (czerwony, potem zielony);
  - W3: `db query --remote` w `deny` (dowolny SQL jako właściciel); sprawdzenia produkcji uruchamia człowiek
    (`scripts/prod-db-checks.sql`). Ochrona gałęzi `main` odrzucona przy jednej osobie; push tylko za zgodą (CLAUDE.md);
  - W4: `@supabase/ssr` przy zapisie nadpisuje `maxAge` na 400 dni i ignoruje `cookieOptions.maxAge` (sprawdzone
    w `dist/main/cookies.js`; prosta poprawka z przeglądu nie działała, test został czerwony). Limit 14 dni
    w `setAll` klienta serwerowego i proxy, usunięcie (`maxAge 0`) bez zmian; mutacja proxy wywraca test.
    Okno przesuwa się przy odświeżeniu tokenu (co najmniej co godzinę aktywności);
  - W5: `client_id`, SAML, autopotwierdzanie i schemat `private` w `check:prod-auth`. Odłożone: `site_url` przez
    `state` (wymaga potwierdzenia na GoTrue), hook przez Management API (token osobisty);
  - W6: tabela w SECURITY.md uzupełniona (klucze legacy, schematy, RLS/Realtime/Storage, manual linking, SSL,
    Deployment Protection);
  - D1: SQL testów API na jawny adres lokalnej bazy (`--remote=<url>`, cel „custom Postgres (127.0.0.1:54322)”),
    `afterAll` kasuje tylko po potwierdzeniu celu; D3: błąd `supabase status` bez stdout (lokalne klucze);
  - I1 (zmienne `SUPABASE_*` a cel CLI) do zbadania w F3; I2 zrobione (`scripts/prod-db-checks.sql`);
    I3 (podglądy 500) opisane w README.
- Ślad: commity `606e2f5`…`bc5cb0c`, `tests/api/`, `scripts/check-prod-auth.ts`, `scripts/prod-db-checks.sql`,
  `lib/supabase/cookie-options.ts`, `vercel.json`, `.claude/settings.json`.

### D-028: Hook wymaga adresu potwierdzonego przez Google
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA (zamyka D-026 B)
- Kontekst: D-026 B odłożyło `email_verified`, bo nie było wiadomo, czy pole jest w payloadzie. Próba B z D-027 pokazała:
  dla Google `user.user_metadata.email_verified = true` (boolean), `email_confirmed_at` w chwili działania hooka puste.
- Decyzja: hook przepuszcza `google` tylko przy `user_metadata.email_verified` równym dokładnie jsonb `true`; tekst
  `"true"`, liczba, `null`, brak pola, brak `user_metadata` albo pole w innym miejscu payloadu dają 403. Ścieżka `email`
  (tylko przy fladze, lokalnie) bez zmian.
- Dlaczego: bez tego konto Google z niepotwierdzonym adresem w dozwolonej domenie albo pasującym do zaproszenia
  dostałoby dostęp; `email_confirmed_at` nie nadaje się, bo Auth ustawia je dopiero po hooku.
- Testy: najpierw czerwony (10 nowych przypadków przepuszczonych + „wszystkie odmowy identyczne”, 11 z 85), po migracji
  `pnpm test:db` 90/90; EXECUTE na hooku nadal tylko dla `supabase_auth_admin`.
- Koszt / ryzyko: warunek opiera się na `user_metadata` wypełnianym przez Supabase z danych Google przy rejestracji
  (użytkownik zmienia je dopiero po utworzeniu konta, a hook działa przed nim). Jeśli Supabase zmieni kształt payloadu,
  hook odrzuci wszystkich (bezpieczny kierunek); wykryje to logowanie w F2-3.
- Ryzyko szczątkowe (przegląd F2-2b, W1): `email_verified = true` potwierdza tylko, że ktoś kiedyś odebrał kod
  na ten adres, a nie że nadal należy do firmy. Zwykłe konto Google założone na adres firmowy (były pracownik
  albo zleceniobiorca, który jeszcze nie logował się do Fleet Guard; osoba czytająca wspólną skrzynkę lub alias)
  przechodzi ścieżkę domenową. Decyzja: warunek na claim `hd` (konto Google Workspace w tej domenie) na ścieżce
  `allowed_domains` dodamy, gdy poznamy domenę i będzie wiadomo, czy firma używa Workspace (nazwę klucza w payloadzie
  trzeba wtedy potwierdzić logowaniem kontem Workspace, jak w D-027 D-B). Do tego czasu ryzyko łagodzi `is_active`
  z F3 (admin wyłącza konto, którego nie rozpoznaje). Ścieżka zaproszeń bez zmian.
- Skąd pomysł: propozycja AI po próbie B; decyzja moja. Ryzyko szczątkowe: security-reviewer, decyzja moja.
- Ślad: `supabase/migrations/*_hook_require_google_email_verified.sql`,
  `supabase/tests/database/hook_before_user_created.test.sql`.

### D-027: Logowanie Google w aplikacji (F2-2b)
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Kontekst: F2-2b (D-026 D). Logowanie przez Supabase Auth i Google, przepływ PKCE z @supabase/ssr, Next 16 (`proxy.ts`).
- Decyzja:
  - A) bez parametru `hd`: zawęża wybór konta do jednej domeny, a zaproszenia (D-010) dopuszczają adresy spoza niej;
    dostęp i tak rozstrzyga hook. Odstępstwo od promptu F2-2 („hd jako wygoda”);
  - B) `next` w callbacku przez `safeNextPath` (allowlista znaków + parser URL). Kontrola z dokumentacji
    Supabase (`startsWith('/')`) przepuszcza `//host`, `/\host` i `/<tab>/host` (test był czerwony: 7 z 20);
  - C) adres powrotu z `NEXT_PUBLIC_SITE_URL` i dokładny wpis na liście przekierowań Supabase, a nie
    z `x-forwarded-host` jak w dokumentacji; błąd z callbacku mapowany na stały kod, bez przepisywania `error_description`
    (**uzupełnione po przeglądzie, I1: GoTrue przyjmuje też każdy adres z hostem `site_url`, niezależnie od portu
    i ścieżki, więc lista nie zawęża przekierowań do jednego adresu**);
  - D) sprawdzenie hooka lokalnie: A) flaga `allow_email_signup = false` i zaproszenie dla testowego konta
    Google; udane pierwsze logowanie dowodzi `provider = 'google'` (jedyna otwarta droga), drugie konto bez zaproszenia
    ma dostać 403; B) tymczasowa podmiana funkcji hooka (psql, bez migracji, cofana przez `db reset`) z `raise log`
    providera i samych nazw kluczy `user` i `user_metadata`, bez wartości; zamyka D-026 B (`email_verified`);
  - E) osobni klienci OAuth w jednym projekcie Google: `fleet-guard-local` (teraz) i `fleet-guard-prod` (F2-3),
    tryb Testing z listą testerów;
  - F) wylogowanie `scope: 'local'` (tylko bieżące urządzenie), Server Action (POST, kontrola Origin w Next).
- Dlaczego: przykłady z dokumentacji są wygodne, ale B i C to otwarte przekierowanie i zależność od nagłówków;
  osobne sekrety ograniczają skutki wycieku lokalnego `.env`.
- Wyniki (2026-12-12, lokalnie):
  - C potwierdzone dodatkowo testem mutacyjnym: `NextRequest.nextUrl` zamienia `127.0.0.1` na `localhost`, więc adres
    liczony z żądania wracałby na inny host niż cookie z weryfikatorem PKCE;
  - D-A: konto zaproszone zalogowane; `auth.users.raw_app_meta_data.provider = 'google'`, `auth.identities.provider =
    'google'`. Drugie konto (tester, bez zaproszenia): log Auth `run_hook … 403`, callback dostał
    `error=access_denied&error_code=&error_description=<komunikat hooka>`, aplikacja pokazała stały komunikat `denied`;
  - D-B: payload Google w hooku: `app_metadata = {provider: "google", providers: ["google"]}`, `user_metadata` z kluczami
    `avatar_url, email, email_verified, full_name, iss, name, phone_verified, picture, provider_id, sub`,
    `user_metadata.email_verified = true`, `email_confirmed_at` jeszcze puste, `identities` puste. Dla porównania
    rejestracja e-mailem: `user_metadata` puste, `email_verified` brak;
  - sprzątanie: `db reset`, md5 `pg_get_functiondef` hooka zgodne z migawką sprzed testu, `pnpm test:db` 80/80.
- Przegląd (security-reviewer, `ea52b9c..b0dcec2`; decyzje moje; twierdzenia o bibliotekach sprawdziłem w kodzie
  i na lokalnym Auth):
  - W1 (ryzyko opisane): `email_verified` nie dowodzi przynależności do firmy, zob. D-028 „Ryzyko szczątkowe”
    i `SECURITY.md` Z-02; warunek `hd` po poznaniu domeny, do tego czasu łagodzi `is_active` (F3);
  - D1 (bez zmian): obawa, że wylogowanie przy awarii Auth zostawia sesję, nie dotyczy zainstalowanej auth-js:
    przy `scope: 'local'` sesja jest usuwana przed żądaniem do Auth (`GoTrueClient.js`, `_signOut`);
  - D2 (poprawione): domyślne opcje `@supabase/ssr` to `httpOnly: false`, `maxAge` 400 dni; wspólne `cookieOptions`
    (`httpOnly`, `secure` przy https, `sameSite: lax`) w kliencie serwerowym i proxy, test najpierw czerwony;
  - D3 (poprawione): test przekierowania zalogowanego z `/login` pod `next`; mutacja wywraca 4 z 6 przypadków;
  - D4 (poprawione): `pnpm dev` na 127.0.0.1;
  - D5 (poprawione): Z-02 w `SECURITY.md` i komentarz hooka w `config.jsonc` wspominają D-028;
  - I1 (sprawdzone): `/authorize` z PKCE, `auth.flow_state.referrer`: `127.0.0.1:9999/x` i `127.0.0.1:3000/inna-sciezka`
    przyjęte, `evil.example` zastąpiony przez `site_url`. Nie jest to podatność (redirectTo z env, kod bez weryfikatora
    PKCE nic nie daje). F2-3: `site_url` produkcji dokładnie równy adresowi aplikacji;
  - I2 (poprawione): tylko `access_denied` daje komunikat o braku dostępu, inne błędy (np. `server_error`) komunikat
    techniczny; test najpierw czerwony;
  - I3 (bez zmian): unieważniony access token działa do `jwt_expiry` (3600 s); dostęp do danych rozstrzyga RLS
    z `is_active_member()` (F3).
- Koszt / ryzyko: bez `hd` pracownik widzi wszystkie swoje konta Google; logowanie nie działa na podglądach Vercela
  (adres spoza listy); w trybie Testing Google odrzuca konto spoza testerów, zanim zapytanie dotrze do hooka, więc próba
  negatywna wymaga drugiego konta na liście testerów.
- Skąd pomysł: propozycja AI; wybory A–F moje.
- Ślad: `lib/auth/safe-next-path.ts`, `lib/site-url.ts`, `lib/supabase/*`, `proxy.ts`, `app/login/`, `app/auth/`,
  `tests/unit/auth/*`, `supabase/config.jsonc`, `supabase/.env` (lokalnie, poza gitem).

### D-026: Hook rejestracji: default deny, domena albo zaproszenie
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Kontekst: Z-02 (logowanie spoza firmy). Przykład SQL „Allow by Domain” w dokumentacji Supabase domyślnie
  przepuszcza adresy spoza list (`-- No match, allow by default`), mimo nagłówka „Reject all others”.
- Decyzja:
  - `private.hook_before_user_created(event)` (SECURITY INVOKER, jak zaleca dokumentacja) zwraca `{}` tylko wtedy,
    gdy domena po ostatnim `@` jest dokładnie na liście `allowed_domains` (bez subdomen) albo istnieje ważne,
    nieużyte zaproszenie; każda inna ścieżka, także brak e-maila, daje 403 z neutralnym komunikatem;
  - A) tabele `allowed_domains`, `invitations` i enum `app_role` już w F2: RLS włączone, odczyt tylko dla
    `supabase_auth_admin`, `anon` i `authenticated` bez uprawnień. Polityki dla ról aplikacji i trigger audytu
    `invitations` dochodzą w F3 (odstępstwo od `.claude/rules/database.md`, bo `audit_log` jeszcze nie istnieje);
  - B) bez sprawdzania `email_verified`: nie wiadomo, czy pole jest w payloadzie; sprawdzę payload w F2-3 i wrócę do tematu
    (**zamknięte 2026-12-12: payload sprawdzony w F2-2b (D-027), hook wymaga `email_verified`, zob. D-028**);
  - C) hook nie sprawdza providera: ogranicza go konfiguracja (w produkcji tylko Google), a lokalnie e-mail służy do testów
    (**zmienione po przeglądzie bezpieczeństwa, zob. „Przegląd” niżej**);
  - D) F2-2 dzielę na F2-2a (hook, tabele, testy) i F2-2b (logowanie Google w aplikacji).
- Dlaczego: jedna droga do „tak” jest łatwa do przetestowania; test jako `supabase_auth_admin` wykrywa brak
  uprawnień, przez który hook zablokowałby wszystkich.
- Testy (uzupełnienie po implementacji): w Supabase `postgres` nie jest superużytkownikiem i nie może zrobić
  `SET ROLE supabase_auth_admin`, a test jako `postgres` (właściciel tabel, `pg_read_all_data`) nie wykrywa braku
  uprawnień. Opcje: 1) testy jako lokalny `supabase_admin` (`pnpm test:db`), hook wołany jako `supabase_auth_admin`,
  asercje po `reset role` (ta rola nie widzi pgTAP); 2) asercje deklaratywne (`has_table_privilege`) jako `postgres`
  + ręczny `curl`. Wybieram 1: sprawdzone, że test failuje po odebraniu `SELECT` i po usunięciu polityki.
  Odrzucone: `GRANT USAGE ON SCHEMA extensions TO supabase_auth_admin` (zmiana produkcji dla testu).
  Koszt: testy bazy biegną jako superużytkownik (hasło `postgres` to publiczna wartość domyślna lokalnego stosu).
- Przegląd (security-reviewer, commit `6113ecc`; decyzje moje):
  - W1 (teraz): przy włączonym providerze e-mail każdy, kto zna adres zaproszonej osoby, zakłada na niego konto
    i przejmuje zaproszenie z rolą; ochroną była tylko ręczna konfiguracja produkcji. Zmiana C: hook przepuszcza
    tylko `app_metadata.provider = 'google'`; `email` wyłącznie przy fladze `private.auth_settings.allow_email_signup`
    (domyślnie `false`, brak wiersza = wyłączone), którą włącza tylko lokalny `supabase/seed.sql`. Sprawdzone przez
    lokalne Auth: przy wyłączonej fladze rejestracja e-mailem z dozwolonej domeny dostaje 403.
  - D1 (teraz): `lower()` przy kolacji UTF-8 zamienia znak Kelvina na `k`. Jedna funkcja `private.normalize_email`
    (tylko ASCII bez białych znaków, małe litery, inaczej null) w hooku i w CHECK zaproszeń. Test wykrył przy tym,
    że CHECK z `=` przepuszczał adres spoza ASCII (`email = null` to null); poprawione na `is not distinct from`.
  - D4 (teraz): testy RLS (`relrowsecurity`), UPDATE/DELETE zaproszeń i domen, granica `expires_at = now()`,
    białe znaki, Unicode, zaproszenie nie otwiera swojej domeny, flaga (wł./wył./brak wiersza); 75 asercji.
  - D3 (do decyzji): proponowane `ALTER DEFAULT PRIVILEGES ... IN SCHEMA private REVOKE EXECUTE ... FROM public`
    nie działa (sprawdzone: nowa funkcja nadal ma EXECUTE dla PUBLIC; per schemat nie da się cofnąć domyślnego
    nadania globalnego). Wybieram C: A) teraz globalnie `ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE
    ON FUNCTIONS FROM public` (nowa funkcja w `private` nie jest wołalna przez nikogo bez jawnego GRANT; w `public`
    role API dalej dostają EXECUTE z ustawień Supabase; rozszerzeń nie dotyczy, tworzy je `supabase_admin`;
    test `private_schema_defaults.test.sql`) + B) w F3 meta-test: żadna funkcja w `private` nie jest wołalna przez
    PUBLIC, `anon` ani `authenticated` poza listą dozwolonych.
  - Seed włącza rejestrację e-mailem, więc `supabase db push --include-seed` na produkcji otworzyłby ją także tam.
    Reguły `deny` w `.claude/settings.json` dla wszystkich wariantów (`supabase`, `pnpm supabase`, `npx supabase`,
    `pnpm exec supabase`; flaga zaraz po `db push` i dalej). Sprawdzone: `pnpm supabase db push --dry-run
    --include-seed` jest blokowane. Jak w D-016: to ograniczenie dla Claude Code, nie granica bezpieczeństwa.
  - F2-3: W3, czyli test API rejestracji (obca domena 403, dozwolona 200) lokalnie i po wdrożeniu oraz sprawdzenie
    ustawień produkcji (`GET /auth/v1/settings`: tylko Google, e-mail wyłączony; hook włączony; flaga `false`).
  - F3: W2 (zmiana e-maila omija hook: członkostwo i rola wiązane z `user_id` w chwili przyjęcia, nie z bieżącym
    e-mailem; test API), D2 (jedno otwarte zaproszenie na adres, `invited_by NOT NULL` poza pierwszym adminem,
    zapis tylko przez funkcję admina; zaproszenie to druga droga do roli obok `admin_set_role()`), `REVOKE INSERT,
    UPDATE` od `service_role` na listach dostępu, `is_active` (Z-17) obowiązkowo.
- Koszt / ryzyko: do F3 listy dostępu zmienia się tylko SQL-em (bez dziennika zmian); testy pgTAP biegną tylko
  lokalnie, dopóki nie powstanie job `db` w CI (pierwszy krok F3). Hook w produkcji włączamy w Dashboardzie
  (dokumentacja nie podaje sposobu przez CLI).
- Skąd pomysł: propozycja AI; warianty A–D i opcję testów 1 wybrałem ja.
- Ślad: `supabase/migrations/*_auth_signup_hook.sql`, `*_auth_signup_hook_hardening.sql`, `*_revoke_default_function_execute.sql`, `supabase/seed.sql`,
  `supabase/tests/database/hook_before_user_created.test.sql`, `private_schema_defaults.test.sql`, `pnpm test:db`,
  `.claude/settings.json`.

### D-025: Standardowy lokalny stos Supabase
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Kontekst: Supabase CLI 3.6 proponuje eksperymentalny, szybszy stos lokalny (`SUPABASE_EXPERIMENTAL_STACK_ENABLED=1 supabase init --force`, nadpisuje `config.jsonc`).
- Rozważane opcje: A) standardowy stos; B) eksperymentalny.
- Decyzja: A.
- Dlaczego: eksperymentalny stos to ryzyko przy przenosinach (WSL2 → macOS → CI); zysk to tylko szybszy start.
- Koszt / ryzyko: wolniejszy `supabase start`.
- Skąd pomysł: propozycja AI przyjęta.

### D-024: ESLint 9 mimo końca wsparcia
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Kontekst: ESLint 9.39.5 jest oznaczony w npm jako niewspierany (gałąź „maintenance”); najnowszy to 10.x.
  Pluginy z `eslint-config-next` 16.5.1 (`eslint-plugin-react`, `-import`, `-jsx-a11y`) deklarują wsparcie najwyżej dla ESLint 9.
- Rozważane opcje: A) zostać na 9; B) ESLint 10 z wymuszeniem peer dependencies.
- Decyzja: A.
- Dlaczego: konfiguracja Next jest wspierana tylko na 9; ESLint to narzędzie deweloperskie, nie trafia do produkcji.
- Koszt / ryzyko: brak poprawek ESLint 9; wracamy do tematu, gdy `eslint-config-next` obsłuży ESLint 10.
- Skąd pomysł: ostrzeżenie pnpm, decyzja moja.

### D-023: Pre-commit przez lefthook: lint zmienionych plików, typecheck całości
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Rozważane opcje: A) lefthook; B) husky.
- Decyzja: A. Pre-commit: `eslint` na plikach w stage'u i `tsc --noEmit` na całym projekcie.
- Dlaczego: jedna binarka i konfiguracja YAML, bez skryptów powłoki (przenośność Windows/WSL2 → macOS).
  Typecheck pojedynczych plików jest niewykonalny: `tsc` sprawdza projekt według `tsconfig`, a plik wyrwany z projektu
  daje fałszywe błędy (odstępstwo od promptu F2-1, zaakceptowane).
- Koszt / ryzyko: typecheck całości wydłuży commit, gdy projekt urośnie; CI i tak sprawdza całość.
- Skąd pomysł: propozycja AI przyjęta.

### D-022: Node 24 LTS w projekcie
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Rozważane opcje: A) Node 26 (aktualny LTS, zainstalowany); B) Node 24 (poprzedni LTS).
- Decyzja: B, `.nvmrc` = 24, instalacja przez nvm (lokalnie v24.24.0).
- Dlaczego: obsługa Node 26 na Vercelu niepotwierdzona; różnica wersji między laptopem a produkcją to ryzyko,
  które szkielet na produkcji (D-006) ma wykryć wcześnie, a nie tworzyć.
- Koszt / ryzyko: przed pracą w projekcie trzeba `nvm use`; do sprawdzenia przy wdrożeniu (F2-3).
- Skąd pomysł: propozycja AI przyjęta.

### D-021: Tailwind CSS v4 do interfejsu
- Data: 2026-12-12 | Faza: 2 | Status: PRZYJĘTA
- Rozważane opcje: A) Tailwind v4; B) CSS Modules (wbudowane w Next.js).
- Decyzja: A.
- Dlaczego: wymaganie 13 (wygoda na telefonie) i rezerwacja w 30 s to głównie responsywne formularze; klasy
  narzędziowe przyspieszają to bez własnego systemu stylów, a na zadaniu na żywo styl jest przy komponencie.
- Koszt / ryzyko: 2 zależności deweloperskie, dużo klas w JSX.
- Skąd pomysł: propozycja AI przyjęta.

### D-020: Koniec Fazy 1 (analiza)
- Data: 2026-12-12 | Faza: 1 | Status: PRZYJĘTA
- Kontekst: analiza sekcja po sekcji (D-002, D-015); każdą sekcję zaakceptowałem po weryfikacji.
- Decyzja: Faza 1 zamknięta. `docs/analiza.md` mieści się w 5 stronach (pandoc, A4, 11 pt); pełny model zagrożeń
  w `SECURITY.md`; obliczenia odtwarza `scripts/analysis/fuel_bounds.py`.
- Wyniki: paliwo poza Octavią 61,9–98,3 l (377–600 zł); okno 12–13.11 ≥ 19,8 l; straty łącznie 377 / 732 / 1355 zł
  (dolna / bazowa / górna); reguły R-01–R-08, golden 9 alertów; 12 zagrożeń K i W w analizie, 20 w SECURITY.md.
- Otwarte na kolejne fazy: progi [Z] (limit licznika na dobę, długość i liczba rezerwacji, tolerancja wstecz) w F4;
  klucz unikalności importu w F5; jednostka licznika z `/state` Tessie w F7; D-010 czeka na odpowiedź rekruterów.
- Ślad: commity od `e4a021e` do `68acc28`.

### D-019: R-01 liczy bilans baku z licznikiem jako zakresem z rejestru
- Data: 2026-12-11 | Faza: 1/6 | Status: PRZYJĘTA
- Kontekst: D-013 podawał ≥ 67 l, ale ta liczba zależy od ZAŁ-5 (miejsce tankowania na trasie), którego aplikacja nie zna.
- Rozważane opcje: A) analiza przy ZAŁ-5, alert bez niego (dwie różne liczby); B) wynik główny bez ZAŁ-5 wszędzie;
  C) aplikacja zna miejsce tankowania (geolokalizacja stacji).
- Decyzja: B. Reguła paliwowa to R-01 (nie R-02): jeden alert na auto i okres, ≥ 61,9 l (377 zł) i najsilniejsze okno
  12–13.11 ≥ 19,8 l; 67,4 l i 26,1 l zostają jako wariant „przy ZAŁ-5”. Pojedyncza transakcja nie ma osobnej reguły
  (52 l mieści się w tolerancji 55 l).
- Dlaczego: analiza i alert podają tę samą liczbę, a najmocniejszy wynik zależy od mniejszej liczby założeń.
- Koszt / ryzyko: dolna granica strat spadła z 411 do 377 zł.
- Skąd pomysł: rozbieżność wykrył AI przy §4, wybór wariantu mój.
- Ślad: commit `67a3c1d`, analiza §1.2 i §4.

### D-018: Bez podsumowania alertu przez AI w MVP
- Data: 2026-12-11 | Faza: 1 | Status: PRZYJĘTA
- Kontekst: „mile widziane” w zadaniu: podsumowanie alertu przez AI bez wysyłania danych osobowych do zewnętrznego modelu.
- Rozważane opcje: a) nie budować w MVP; b) wysyłać tylko kod reguły i liczby (bez dat, auta, osób); c) lokalny model.
- Decyzja: a.
- Dlaczego: auto + godziny da się powiązać z osobą przez rezerwacje, więc to nadal dane osobowe (pseudonimowe);
  b) daje podsumowanie o niskiej wartości; c) niewykonalne na darmowym Vercelu. Wyjaśnienie alertu i tak jest tekstem z danymi źródłowymi.
- Koszt / ryzyko: rezygnujemy z punktu „mile widziane”.
- Skąd pomysł: propozycja AI przyjęta.
- Ślad: analiza §7, Z-15.

### D-017: Funkcje wołane przez API w `public`, pomocnicze w `private`
- Data: 2026-12-11 | Faza: 1 | Status: PRZYJĘTA
- Kontekst: funkcja wołana przez `/rpc` z JWT użytkownika musi być w schemacie wystawionym przez API; CLAUDE.md
  wymagał `private.admin_set_role()`, a reguła SQL trzymała wszystkie funkcje `SECURITY DEFINER` w `private`.
- Rozważane opcje: A) wołane przez API w `public` (kontrola roli w środku, `GRANT` tylko `authenticated`, lista dozwolonych
  meta-testu); B) zostają w `private`, Server Action woła je kluczem secret; C) wrapper `SECURITY INVOKER` w `public` + `USAGE` na `private`.
- Decyzja: A.
- Dlaczego: B traci `auth.uid()` (w dzienniku „system” zamiast admina) i przenosi granicę bezpieczeństwa do kodu aplikacji;
  C daje tę samą ekspozycję co A przy większej ilości kodu.
- Koszt / ryzyko: każda funkcja w `public` jest atakowalna przez API, więc musi być na liście dozwolonych meta-testu
  i mieć test odmowy dla roli bez uprawnień.
- Skąd pomysł: problem wykryty przez AI przy §6, wybór wariantu mój.
- Ślad: CLAUDE.md, `.claude/rules/database.md`, `.claude/agents/security-reviewer.md`, analiza §6.

### D-016: Uszczelnienie uprawnień Claude Code
- Data: 2026-12-11 | Faza: 0 | Status: PRZYJĘTA
- Kontekst: przegląd F0-1 wykazał luki: `.env*` nie był w `.gitignore` (ryzyko commita sekretów); `Read(./.env)` nie obejmował podkatalogów (`supabase/.env`); blokady `db reset --linked` i `db push` dało się obejść przez `npx` i `pnpm exec`.
- Rozważane opcje dla `.env.*`: A) lista konkretnych wariantów (`.env.local`, `.env.*.local`, `.env.development`, `.env.production`, `.env.test`); B) `**/.env.*`, ale wtedy blokuje też `.env.example` (reguły uprawnień nie mają negacji, a `deny` wygrywa z `allow`).
- Decyzja: A. Dodatkowo `**/.env`, warianty `npx` i `pnpm exec` (reset w `deny`, push w `ask`), w `.gitignore` `.env*` z wyjątkiem `.env.example` oraz artefakty budowania. Bez hooka na Bash.
- Dlaczego: `.env.example` ma zostać czytelny; push na produkcję będzie potrzebny, ale zawsze za moją zgodą. Test na atrapie `.env` pokazał, że reguły `Read` blokują też `cat .env` i `grep` po ścieżce bezwzględnej, więc hook nie jest potrzebny.
- Koszt / ryzyko: plik o nietypowej nazwie (np. `.env.staging`) nie jest chroniony przed odczytem; nie sprawdzono, czy reguły obejmują odczyt przez interpreter (np. Python); wzorce poleceń da się obejść innymi formami wywołania, więc to ograniczenie wygody, nie granica bezpieczeństwa.
- Skąd pomysł: propozycja AI (przegląd F0-1), zmieniona: wariant A zamiast `**/.env.*`, push w `ask`.
- Ślad: commit `chore: uszczelnienie uprawnień`.

### D-015: Analiza w repozytorium, prowadzona w Claude Code
- Data: 2026-12-11 | Faza: 1 | Status: PRZYJĘTA
- Kontekst: analiza ma być oddana jako Markdown lub PDF; liczby muszą być odtwarzalne; historia pracy z AI ma być czytelna.
- Rozważane opcje: A) czat w claude.ai, potem przeniesienie do repo; B) Claude Code w repo (`docs/analiza.md` + skrypt obliczeń).
- Decyzja: B.
- Dlaczego: historia promptów w jednym miejscu; historia gita pokazuje, jak analiza dojrzewała; obliczenia odtwarzalne skryptem.
- Koszt / ryzyko: przed Fazą 1 musi być gotowe środowisko (Faza 0).
- Skąd pomysł: propozycja AI.

### D-014: Konfiguracja Claude Code w repozytorium
- Data: 2026-12-11 | Faza: 0 | Status: PRZYJĘTA
- Kontekst: reguły „bez wyjątków” zapisane tylko w CLAUDE.md są przestrzegane prawie zawsze, ale nie zawsze.
- Decyzja:
  - reguły odmowy w `.claude/settings.json` (odczyt `.env*`, reset bazy produkcyjnej) i pytanie przed `git push` / `db push`;
  - reguły ścieżkowe w `.claude/rules/`;
  - recenzent `security-reviewer` tylko do odczytu;
  - skille `/nowa-regula` i `/incydent`;
  - krótki CLAUDE.md;
  - typecheck i lint wymusza pre-commit i CI, a nie hook `Stop`.
- Dlaczego: zgodne z dokumentacją Claude Code (to, co musi zadziałać zawsze, idzie do reguł odmowy i hooków); procedury na zadanie na żywo są gotowe.
- Koszt / ryzyko: wzorce reguł odmowy trzeba sprawdzić komendą `/permissions`.
- Skąd pomysł: propozycja AI.

### D-013: Bilans baku jako główna reguła paliwowa
- Data: 2026-12-11 | Faza: 1/6 | Status: ZASTĄPIONA przez D-019
- Kontekst: pojedyncze 52 l > 50 l to słaby dowód (rzeczywista pojemność bywa większa od nominalnej); atrybucja nadwyżki do paragonu daje fałszywe alarmy (Marek 10.11).
- Decyzja: R-02 liczy maksimum po oknach (Σ litrów − pojemność × (1+t) − km × norma × (1+t)) i tworzy alert na pojazd i okres. R-03 (pojedyncza transakcja) zostaje jako słaby sygnał.
- Dlaczego: wynik jest odporny na założenia (≥ 67 l nawet w wariancie najkorzystniejszym) i nie wskazuje osoby bez podstaw.
- Skąd pomysł: propozycja AI.
- Ślad: `scripts/analysis/fuel_bounds.py`, test golden.

### D-012: Integracja z Tessie: jednostki, licznik, atrapa
- Data: 2026-12-11 | Faza: 7 | Status: PRZYJĘTA 2026-12-14 (realizacja w D-035; jednostka licznika z `TESSIE_ODOMETER_UNIT` zamiast stałego założenia „mile”)
- Kontekst: dokumentacja Tessie: `/drives` nie zwraca licznika bezwzględnego, domyślna jednostka to mile; `/state` zwraca `vehicle_state.odometer` bez parametru jednostki.
- Decyzja:
  - `distance_format=km`;
  - licznik kotwiczony odczytem z `/state` (konwersja jednostek + test);
  - atrapa na poziomie HTTP, z kształtem odpowiedzi jak w prawdziwym API;
  - ten sam klient HTTP dla atrapy i produkcji (`TESSIE_MODE`).
- Dlaczego: kod integracji jest testowany tak, jak będzie działał z prawdziwym API.
- Koszt / ryzyko: jednostkę z `/state` trzeba potwierdzić na prawdziwym aucie; do tego czasu jest to opisane założenie.
- Skąd pomysł: propozycja AI.

### D-011: Klucze Supabase: publishable i secret
- Data: 2026-12-11 | Faza: 2 | Status: PRZYJĘTA 2026-12-14 (wdrożona; status potwierdzony w F8, D-036)
- Kontekst: nowe projekty Supabase nie mają kluczy anon i service_role; zastępują je publishable i secret.
- Decyzja: `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` w przeglądarce, `SUPABASE_SECRET_KEY` tylko na serwerze. W README: „service_role z treści zadania = secret key”.
- Skąd pomysł: propozycja AI.

### D-010: Dostęp: domena firmowa + zaproszenia z rolą
- Data: 2026-12-11 | Faza: 3 | Status: PRZYJĘTA 2026-12-12 (wariant B, realizacja w D-026; nazwa domeny nadal czeka na odpowiedź rekruterów)
- Kontekst: nie mam domeny Google Workspace; rekruterzy mają dostać role, zanim się zalogują.
- Rozważane opcje: A) tylko domena; B) domena + jawna lista zaproszeń z rolą (nadawaną przy pierwszym logowaniu).
- Decyzja: wstępnie B. Hook rejestracji domyślnie odrzuca; zaproszenia zarządzane przez admina i audytowane.
- Koszt / ryzyko: wyjątek od „tylko domena” musi być opisany w SECURITY.md.
- Skąd pomysł: propozycja AI.

### D-009: Testy uprawnień na dwóch poziomach
- Data: 2026-12-11 | Faza: 3 | Status: PRZYJĘTA 2026-12-14 (wdrożona; status potwierdzony w F8, D-036)
- Decyzja: pgTAP (polityki, constrainty, triggery, meta-testy konfiguracji) + testy API (supabase-js z kluczem publishable i prawdziwym JWT).
- Dlaczego: wymaganie mówi o próbach „także przez bezpośrednie zapytanie do API Supabase”. Testy API są dowodem dokładnie na to, a pgTAP szybko i precyzyjnie testuje bazę.
- Skąd pomysł: propozycja AI.

### D-008: Test „golden”: dane z zadania → oczekiwane alerty
- Data: 2026-12-11 | Faza: 6 | Status: PRZYJĘTA 2026-12-14 (wdrożona; status potwierdzony w F8, D-036)
- Decyzja: test sprawdza dokładną listę alertów na danych z tabel zadania oraz **brak** alertów dla pułapek (10.11 07:50, 16.11 15:10, 17.11 różnica 1 km).
- Dlaczego: łączy analizę (§4) z kodem; każda rozbieżność jest od razu widoczna.
- Skąd pomysł: propozycja AI.

### D-007: Gdzie żyje logika: niezmienniki w bazie, detekcja w TS
- Data: 2026-12-11 | Faza: 2 | Status: PRZYJĘTA 2026-12-14 (wdrożona; status potwierdzony w F8, D-036)
- Rozważane opcje: A) reguły w SQL; B) reguły w TS; C) niezmienniki (kolizje, licznik, audit) w bazie + reguły detekcji jako czyste funkcje TS z rejestrem.
- Decyzja: C.
- Dlaczego: baza gwarantuje to, czego nie wolno obejść; reguły w TS łatwo testować i dodawać w 45 minut na spotkaniu.
- Koszt / ryzyko: alerty zapisuje kod serwera kluczem secret, więc tylko w jednym module (`lib/supabase/admin.ts`).
- Skąd pomysł: propozycja AI.

### D-006: Chodzący szkielet na produkcji już w Fazie 2
- Data: 2026-12-11 | Faza: 2 | Status: PRZYJĘTA 2026-12-14 (wdrożona; status potwierdzony w F8, D-036)
- Kontekst: v1 planu zakładała wdrożenie dopiero w Fazie 8.
- Decyzja: w Fazie 2 na Vercel stoją logowanie Google, ograniczenie domeny, CI i migracje; potem wdrażam każdy przyrost.
- Dlaczego: ryzyka konfiguracji (OAuth, klucze, migracje, cron) wychodzą na początku, a nie dzień przed oddaniem.
- Skąd pomysł: propozycja AI.

### D-005: Środowisko pracy przenośne między Windows i macOS
- Data: 2026-12-11 | Faza: 0 | Status: PRZYJĘTA
- Kontekst: projekt robię na Windowsie, a na spotkanie przynoszę laptopa z macOS.
- Rozważane opcje: A) natywny Windows; B) Windows + WSL2 (Ubuntu); C) od razu tylko Mac.
- Decyzja: B, czyli WSL2 na Windowsie, plus:
  - `.gitattributes` (LF);
  - przypięta wersja Node i pnpm;
  - skrypty bez składni zależnej od systemu;
  - testy niezależne od strefy czasowej maszyny.
- Dlaczego: WSL2 jest najbliżej macOS, CI (Ubuntu) i Vercela (Linux). Mniej niespodzianek przy przenosinach.
- Koszt / ryzyko: repo musi leżeć w systemie plików WSL (szybkość Dockera).
- Skąd pomysł: propozycja AI przyjęta.
- Ślad: Faza 0.

### D-004: Synchronizacja z Tessie: dzienny cron + ręczny przycisk
- Data: 2026-12-11 | Faza: 2 | Status: PRZYJĘTA 2026-12-14 (wariant B, realizacja w D-035)
- Kontekst: Vercel Hobby pozwala na cron najwyżej raz dziennie.
- Rozważane opcje: A) dzienny cron; B) cron + przycisk „Synchronizuj teraz” dla admina;
  C) B + zaplanowany workflow GitHub Actions wołający endpoint częściej.
- Decyzja: wstępnie B.
- Dlaczego: spełnia wymaganie bez płatnego planu; C dodaje drugi mechanizm do utrzymania.
- Skąd pomysł: propozycja AI.

### D-003: Agent może proponować zmiany, ale nie wprowadza ich po cichu
- Data: 2026-12-11 | Faza: 0 | Status: PRZYJĘTA
- Kontekst: sztywne kroki blokują lepsze pomysły; pełna swoboda grozi chaosem.
- Decyzja: zasady bezpieczeństwa w CLAUDE.md są nienaruszalne, reszta jest do dyskusji.
  Agent zgłasza propozycję przed implementacją, a ja decyduję.
- Dlaczego: zachowuję kontrolę i korzystam z pomysłów AI; w historii widać moje decyzje.
- Skąd pomysł: mój.
- Ślad: CLAUDE.md, sekcja „Sposób pracy”.

### D-002: Analizę liczy Claude, ja weryfikuję i decyduję
- Data: 2026-12-11 | Faza: 1 | Status: PRZYJĘTA
- Kontekst: zadanie dopuszcza AI; liczy się rozumowanie i umiejętność obrony wniosków.
- Decyzja: Claude liczy krok po kroku i oznacza fakty, interpretacje i założenia;
  ja sprawdzam wybrane liczby, wybieram założenia i akceptuję sekcje.
- Koszt / ryzyko: muszę rozumieć każdą liczbę, bo na spotkaniu bronię jej sam.
- Skąd pomysł: mój.
- Ślad: PROMPTY.md, prompt A; README, sekcja „Praca z AI”.

### D-001: Najpierw analiza, potem architektura i kod
- Data: 2026-12-11 | Faza: 0 | Status: PRZYJĘTA
- Kontekst: rozważałem start od architektury.
- Rozważane opcje: A) architektura → kod → analiza; B) analiza → architektura → kod.
- Decyzja: B.
- Dlaczego: zadanie każe budować aplikację „według analizy”; model zagrożeń, model danych
  i MVP to część analizy; spotkanie zaczyna się od dochodzenia.
- Skąd pomysł: propozycja AI, przyjęta po dyskusji.
