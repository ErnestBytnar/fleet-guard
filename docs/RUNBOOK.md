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
   pnpm supabase db push --dry-run   # lista migracji do wysłania
   pnpm supabase db push
   ```
   Nigdy `--include-seed` (seed włącza rejestrację e-mailem). Migracje piszemy zgodne wstecz: stara wersja
   aplikacji musi działać na nowej bazie, bo przez chwilę działają razem.
3. **Sprawdzenie bazy:** `pnpm supabase db query --remote --read-only -f scripts/prod-db-checks.sql`.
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
2. `pnpm supabase db push --dry-run`: lista ma zawierać dokładnie te sześć migracji; potem `pnpm supabase db push`.
3. `pnpm supabase db query --remote --read-only -f scripts/prod-db-checks.sql`: nowe wiersze (EXECUTE na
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

## Cofnięcie

- **Aplikacja:** Vercel, Deployments, poprzedni deployment, „Promote to Production” (rollback). Działa od razu,
  bo migracje są zgodne wstecz.
- **Baza:** migracji nie cofamy edycją ani `db reset` na produkcji. Błąd naprawia nowa migracja (najpierw test
  lokalnie), wysłana według kroków wyżej.
