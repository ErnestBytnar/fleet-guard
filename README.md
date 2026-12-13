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
