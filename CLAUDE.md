# Fleet Guard

Rezerwacja 4 aut służbowych (3 spalinowe + Tesla Model 3) i wykrywanie nadużyć. Zadanie rekrutacyjne.
Wymagania i ich uzasadnienie: `docs/analiza.md` (reguły R-xx, zagrożenia Z-xx). Decyzje: `docs/DZIENNIK_DECYZJI.md`.
Reguły dla SQL i dla kodu TS są w `.claude/rules/` i ładują się przy pracy w danym katalogu.

## Komendy
<!-- uzupełnić po utworzeniu szkieletu (Faza 2) -->
- Instalacja: `pnpm install` · Dev: `pnpm dev`, otwieraj http://127.0.0.1:3000, nie localhost (inny host dla cookies, logowanie PKCE się nie uda)
- Sprawdzenie: `pnpm lint` · `pnpm typecheck` · `pnpm test` (jednostkowe, TZ=UTC)
- Jeden plik testów: `pnpm vitest run <ścieżka>`
- Baza lokalna: `pnpm supabase start` · `pnpm supabase db reset` (migracje + seed od zera) · `pnpm test:db` (pgTAP)
- `pnpm test:db` łączy się z lokalną bazą jako superużytkownik `supabase_admin` (testy przełączają się na `supabase_auth_admin`, D-026). Nie używaj gołego `supabase test db --remote`: bez URL-a celuje w projekt produkcyjny.
- Zmiana `supabase/config.jsonc` (np. hooki Auth) działa dopiero po `pnpm supabase stop` + `pnpm supabase start`; `db reset` jej nie przeładowuje.
- Testy uprawnień przez REST: `pnpm test:api` (wymaga `pnpm supabase start`)
- Test e2e ekranów (sesja lokalnego użytkownika, formularze jak bez JS): `pnpm test:e2e` (wymaga `pnpm supabase start` i `pnpm dev`)
- Test golden (dane z zadania → oczekiwane alerty): `pnpm test:golden`
- Obliczenia do analizy: `python3 scripts/analysis/fuel_bounds.py`

## Decyzje, których nie widać w kodzie
- Granicą bezpieczeństwa jest Postgres (RLS, constrainty, triggery, uprawnienia). Server Actions to wygoda, nie zabezpieczenie.
- Role są tylko w `public.user_roles`; zmienia je wyłącznie `public.admin_set_role()` (kontrola roli admin w środku funkcji). Nigdy nie czytamy roli z `user_metadata`.
- Funkcje wołane przez API (`/rpc`) są w `public`, na liście dozwolonych meta-testu; pomocnicze i triggery w `private` (D-017).
- Dostęp: domena z `allowed_domains` albo zaproszenie z `invitations` (rola nadawana przy pierwszym logowaniu). Hook rejestracji odrzuca domyślnie.
- Klucze Supabase: publishable (przeglądarka) i secret (tylko serwer). „service_role” z treści zadania = klucz secret.
- Detekcja: reguły to czyste funkcje TS w `lib/rules` z rejestrem; niezmienniki (kolizje, licznik, audit) egzekwuje baza.
- Import CSV odrzuca wiersze błędne formalnie, nigdy podejrzane. Podejrzane importujemy i tworzymy alert.
- Alert dotyczy pojazdu i okresu; osoba jest „powiązana”, nie „winna”. Teksty alertów są neutralne i wskazują dane źródłowe.
- Tessie: `distance_format=km`; przejazdy nie mają licznika bezwzględnego, kotwiczymy go odczytem z `/state` (jednostka do potwierdzenia: prawdopodobnie mile). Współrzędne i adresy odrzucamy przy mapowaniu.

## Pułapki
- Supabase nadaje rolom anon i authenticated uprawnienia do tabel w `public`, więc tabela bez RLS jest otwarta. Widok bez `security_invoker` omija RLS. Funkcja w `public` jest wołalna przez `/rpc`.
- Czas: `timestamptz` i `tstzrange`; Europe/Warsaw tylko na wejściu i wyjściu. Godziny nieistniejące przy zmianie czasu odrzucamy.
- Przenośność (Windows/WSL2 → macOS → CI → Vercel): dokładna wielkość liter w importach, skrypty bez składni basha, końce linii LF.
- Darmowy Supabase usypia projekt po 7 dniach bez aktywności; Vercel Hobby uruchamia cron najwyżej raz dziennie.

## Sposób pracy
- Zasady bezpieczeństwa są sztywne. Wszystko inne jest do dyskusji: jeśli widzisz lepsze rozwiązanie albo uważasz polecenie za błędne, napisz to PRZED implementacją (różnica, zyski, koszty, rekomendacja). Nie zmieniaj podejścia po cichu; decyzję podejmuję ja.
- Tempo: całe części fazy naraz, commit po każdym kroku, jeden raport na końcu. Drobne decyzje podejmujesz sam według planu i analizy; w raporcie wypisz je w sekcji „Decyzje podjęte samodzielnie”.
- Kolejność wdrożenia: najpierw `db push` na produkcję (robię ja), potem `git push` (Vercel wdraża `main` od razu).
  Commitów z nową migracją nie wypychasz, dopóki nie potwierdzę migracji na produkcji. Procedura: `docs/RUNBOOK.md`.
- Zatrzymaj się i zapytaj tylko przy: bezpieczeństwie, odejściu od analizy, produkcji (każdy zapis, w tym `--remote` bez `--read-only`, `git push`) albo czymś nieodwracalnym.
- `security-reviewer` raz, na koniec fazy.
- Zmiana uprawnień albo reguły: najpierw test pokazujący problem (czerwony), potem poprawka.
- Małe kroki, jeden cel na commit (Conventional Commits). Problemy spoza zakresu zgłaszaj na końcu jako „Uwagi poza zakresem”, bez naprawiania.
- Pokazuj dowody: uruchomioną komendę i jej wynik.
- Po mojej decyzji zaproponuj wpis do `docs/DZIENNIK_DECYZJI.md`. Zmiana względem analizy trafia też do README („Zmiany względem analizy”).
- Kod i nazwy po angielsku; dokumentacja i teksty UI po polsku.
