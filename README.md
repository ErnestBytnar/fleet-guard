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

Sprawdzenia: `pnpm lint`, `pnpm typecheck`, `pnpm test` (jednostkowe), `pnpm test:db` (pgTAP, w tym meta-testy
konfiguracji), `pnpm test:api` (rejestracja i ataki na uprawnienia przez API, wymaga `pnpm supabase start`).
CI (GitHub Actions) uruchamia wszystko przy każdym pushu; job `db` stawia lokalny Supabase w Dockerze.

Pierwszy administrator (lokalnie i na nowej bazie): zaproszenie startowe dopisane przez właściciela bazy (SQL Editor
albo `pnpm supabase db query`), potem logowanie tym adresem. Kolejne osoby zaprasza już admin w aplikacji
(`admin_invite`), a role zmienia `admin_set_role`.

```
insert into public.invitations (email, role, bootstrap, expires_at)
values ('ja@example.com', 'admin', true, now() + interval '7 days');
```

## Wdrożenie (D-029)

Supabase (projekt `grnwlieuukxdcplsovai`, `eu-west-1`) + Vercel (funkcje w `dub1`, `vercel.json`).
Wypchnięcie na `main` wdraża aplikację; migracje bazy wysyłamy osobno.

1. Migracje: `pnpm supabase db push --remote --dry-run`, potem bez `--dry-run`. Nigdy `--include-seed`:
   seed włącza rejestrację e-mailem. Reguła `deny` w `.claude/settings.json` łapie tylko podstawowe formy polecenia,
   więc to ograniczenie wygody dla Claude Code, nie zabezpieczenie.
2. Auth w panelu Supabase według tabeli „Konfiguracja produkcji poza repozytorium” w [`SECURITY.md`](SECURITY.md).
   Nie przez `supabase config push`: `config.jsonc` zawiera ustawienia lokalne.
3. Vercel, zmienne środowiskowe: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `NEXT_PUBLIC_SITE_URL` (tylko Production, dokładnie adres aplikacji), `ENABLE_EXPERIMENTAL_COREPACK=1`;
   Node 24.x. `NEXT_PUBLIC_*` trafiają do kodu przy budowaniu, więc ich zmiana wymaga nowego builda.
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

## Zmiany względem analizy

Brak w Fazie 2.
