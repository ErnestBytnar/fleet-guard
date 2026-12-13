# SECURITY.md: Fleet Guard

> Szkic z fazy analizy (F1). Sekcje „co zabezpieczyłem”, „co świadomie pominąłem” i odnośniki do testów
> uzupełnimy w F8, gdy powstanie kod. Skrócona wersja (12 zagrożeń o priorytecie K i W) jest w `docs/analiza.md` §5.

## Model zagrożeń

Priorytet: **K** łamie wymaganie bezpieczeństwa z zadania albo otwiera wszystkie dane; **W** fałszuje dowody
albo ujawnia dane osobowe; **Ś** ograniczony skutek lub trudny atak; **N** uciążliwość.
Progi oznaczone [Z] ustalamy w fazie rezerwacji (F4).

| ID | Aktor | Zagrożenie | Pr. | Zabezpieczenie | Test |
|---|---|---|---|---|---|
| Z-01 | pracownik | nadaje sobie rolę (UPDATE/INSERT w `user_roles`, RPC, `user_metadata`) | K | role tylko w `user_roles`; zapis wyłącznie przez `public.admin_set_role()` (kontrola roli w środku, D-017); roli nie czytamy z `user_metadata` | API: 4 próby |
| Z-02 | zewnętrzny | logowanie kontem spoza firmy | K | tylko Google z `email_verified = true` (D-028); hook `before_user_created` domyślnie odrzuca; `allowed_domains` lub `invitations`; bez `hd` w adresie logowania (D-027 A). Ryzyko szczątkowe: zwykłe konto Google założone na adres firmowy (np. były pracownik, wspólna skrzynka) ma `email_verified = true` i przechodzi ścieżkę domenową; warunek na claim `hd` (Workspace) dodamy po poznaniu domeny, do tego czasu łagodzi je `is_active` (F3) | pgTAP hooka: domena, zaproszenie, obca, brak e-maila, `email_verified` (false, brak, zły typ, złe miejsce); API `pnpm test:api` (obca 403, dozwolona 200); produkcja `pnpm check:prod-auth` + logowanie kontem bez zaproszenia (D-029) |
| Z-03 | pracownik | odczyt cudzych liczników i paliwa | W | RLS: tylko własne; zajętość przez widok `security_invoker` bez danych licznika | API |
| Z-04 | pracownik | fałszywy licznik (cofnięcie, absurdalny przyrost, przepisanie poprzedniego) | W | licznik rośnie zgodnie z czasem odczytu; limit przyrostu na dobę [Z: 1000 km]; Tesla tylko z API; R-04, R-05 | pgTAP |
| Z-05 | pracownik | blokowanie floty rezerwacjami | Ś | `EXCLUDE` na nakładanie; limit długości [Z: 14 dni] i liczby przyszłych rezerwacji [Z: 3] | pgTAP |
| Z-06 | pracownik | rezerwacja dopisana lub zmieniona po fakcie, by „przykryć” przejazd | W | brak rezerwacji wstecz [Z: tolerancja 15 min]; **rezerwacja utworzona po zdarzeniu go nie pokrywa** (R-02, R-06, R-07 sprawdzają `created_at`); zmiany w dzienniku | pgTAP, golden |
| Z-07 | admin | zamyka alert bez uzasadnienia albo we własnej sprawie | W | komentarz wymagany (`CHECK`); **admin nie zamyka alertu, w którym jest osobą powiązaną** (zasada dwóch par oczu, w firmie co najmniej 2 adminów); alertów nie da się usunąć; księgowość widzi zamknięte alerty z komentarzem | API |
| Z-08 | pracownik, księgowość | wgląd w alerty o innych (stygmatyzacja) | W | alerty widzi tylko admin i księgowość; **pracownik nie widzi alertów, także o sobie**: alert to hipoteza, a dostęp do własnych danych daje wniosek z RODO | API |
| Z-09 | admin, klucz secret | edycja lub usunięcie dziennika zmian | K | `REVOKE UPDATE/DELETE/TRUNCATE`, triggery blokujące, łańcuch hashy; nie chroni przed właścicielem bazy (SECURITY.md) | API + weryfikacja łańcucha |
| Z-10 | deweloper, zewnętrzny | wyciek klucza secret lub **tokenu Tessie**. Token obsługuje wszystkie API Tessie, w tym komendy (np. `unlock`), i zapytania Tesla Fleet API przez `api.tessie.com`: **wyciek = możliwość otwarcia auta**. Dokumentacja nie opisuje tokenów tylko do odczytu [Z, do sprawdzenia] | K | moduły `server-only`, bez `NEXT_PUBLIC_`; token tylko w nagłówku, nigdy w URL i logach; `.gitignore`, reguły `deny`, blokada wypchnięcia sekretów na GitHubie; **procedura wymiany tokenu** (niżej) | test: brak nazw sekretów w kodzie dla przeglądarki |
| Z-11 | zewnętrzny, konfiguracja | cron bez sekretu; atrapa Tessie w produkcji | W | `Bearer CRON_SECRET`, odrzucenie przy braku zmiennej; `TESSIE_MODE=mock` zablokowany w produkcji | unit |
| Z-12 | pracownik | formuła w polu tekstowym trafia do eksportu CSV | Ś | neutralizacja w `lib/csv/export` | unit |
| Z-13 | admin | manipulacja importem (pominięcie, podmiana, duplikaty) | Ś | import tylko dopisuje; klucz unikalności; plik i raport importu w dzienniku | unit + pgTAP |
| Z-14 | system, admin | nadmiar danych z Tessie (lokalizacje) | W | lista dozwolonych pól; tabele bez kolumn na współrzędne | unit |
| Z-15 | system | dane osobowe do zewnętrznego modelu AI | Ś | podsumowanie alertu bez danych osobowych albo bez zewnętrznego modelu (§7) | unit |
| Z-16 | pracownik | XSS przez pola tekstowe | Ś | React escapuje tekst, bez `dangerouslySetInnerHTML`, CSP | unit |
| Z-17 | były pracownik | zachowuje dostęp | Ś | `is_active` w RLS (`private.is_active_member()`); zaproszenia wygasają | pgTAP |
| Z-18 | admin | zmienia role i zaciera ślad; usuwa ostatniego admina | Ś | zmiany ról w dzienniku; zakaz usunięcia ostatniego admina | pgTAP |
| Z-19 | deweloper | tabela bez RLS, `SECURITY DEFINER` wołalna przez API, widok bez `security_invoker` | W | meta-testy pgTAP w CI | pgTAP |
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
| RLS, Realtime, Storage | każda tabela `public` z RLS; publikacja `supabase_realtime` pusta; brak publicznych bucketów | dane poza RLS (Z-19) | `scripts/prod-db-checks.sql`; od F3 meta-testy pgTAP |
| Wymuszanie SSL bazy | **wyłączone (do decyzji, D-029)** | połączenie z bazą bez szyfrowania | `pnpm supabase ssl-enforcement get --project-ref <ref> --experimental` |
| Vercel | `NEXT_PUBLIC_SITE_URL` tylko Production; bez `SUPABASE_SECRET_KEY`, dopóki niepotrzebny; funkcje w `dub1` (`vercel.json`) | Z-10 | panel Vercela |
| Vercel Deployment Protection | podglądy za logowaniem Vercela (Standard Protection) **[do potwierdzenia w panelu]** | podgląd z niedokończonym kodem dostępny publicznie | panel Vercela |
| Ciasteczka `sb-*` | `HttpOnly`, `Secure`, `SameSite=Lax`, `Max-Age` najwyżej 14 dni (W4) | kradzież sesji przez XSS (Z-16) | `tests/unit/auth/session-cookies.test.ts`; na produkcji: nagłówki weryfikatora PKCE (curl), ciasteczka sesji w przeglądarce |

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
