---
paths:
  - "app/**"
  - "lib/**"
  - "components/**"
  - "tests/**"
---
# Reguły dla kodu aplikacji (Next.js, TypeScript)

- Sekrety (`SUPABASE_SECRET_KEY`, `TESSIE_API_TOKEN`, `CRON_SECRET`) tylko w modułach z `import 'server-only'`. Nigdy z prefiksem `NEXT_PUBLIC_`, nigdy w logach ani w komunikatach błędów.
- Klient z kluczem secret istnieje wyłącznie w `lib/supabase/admin.ts`. Każde jego użycie ma komentarz, dlaczego nie da się tego zrobić sesją użytkownika.
- Autoryzacja po stronie serwera: `supabase.auth.getUser()` albo `getClaims()`, nigdy `getSession()`.
- Każde wejście Server Action i route handlera walidowane schematem zod. Użytkownik dostaje komunikat bez szczegółów technicznych.
- Endpoint crona sprawdza `Authorization: Bearer ${CRON_SECRET}` i odrzuca żądanie, gdy zmiennej brak. Atrapa Tessie odpowiada tylko przy `TESSIE_MODE=mock`.
- Mapowanie danych z Tessie to allowlista pól. Współrzędne, adresy i ścieżki nie przechodzą dalej (test to sprawdza).
- Eksport CSV wyłącznie przez `lib/csv/export` (neutralizacja formuł, BOM, średnik).
- Czas wyłącznie przez `lib/time` (Europe/Warsaw). Zakaz `new Date('YYYY-MM-DD HH:mm')` bez strefy.
- Reguły wykrywania: jedna reguła = jeden plik w `lib/rules`, czysta funkcja zarejestrowana w `registry.ts`, test z przypadkami pozytywnymi i negatywnymi.
- Teksty alertów: neutralne, z danymi źródłowymi (ID transakcji i odczytów), bez słów oskarżających.
- Importy z dokładną wielkością liter; skrypty w `package.json` bez składni basha; testy uruchamiane z `TZ=UTC`.
- UI mobile-first; ścieżka rezerwacji ma zająć najwyżej 30 sekund.
