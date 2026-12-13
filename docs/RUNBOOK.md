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

## Cofnięcie

- **Aplikacja:** Vercel, Deployments, poprzedni deployment, „Promote to Production” (rollback). Działa od razu,
  bo migracje są zgodne wstecz.
- **Baza:** migracji nie cofamy edycją ani `db reset` na produkcji. Błąd naprawia nowa migracja (najpierw test
  lokalnie), wysłana według kroków wyżej.
