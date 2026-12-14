---
name: nowa-regula
description: Procedura dodania nowej reguły wykrywania nadużyć (alertu) razem z testem i wdrożeniem. Uruchamiana ręcznie.
argument-hint: "[opis reguły]"
disable-model-invocation: true
---
Dodajemy regułę: $ARGUMENTS

Pracuj krokami. Po kroku 1 zatrzymaj się i poczekaj na moją akceptację.

1. **Specyfikacja, bez kodu:**
   - kod reguły (`UPPER_SNAKE`) i kolejny numer R-xx;
   - warunek, progi i tolerancje, potrzebne dane wejściowe;
   - które wiersze z danych zadania reguła łapie, a których nie;
   - ryzyko fałszywych alarmów;
   - neutralna treść wyjaśnienia alertu;
   - klucz deduplikacji.
2. **Test (czerwony):** przypadki pozytywne i negatywne w `tests/unit/rules/<plik reguły>.test.ts` (tam szuka ich `pnpm test`) na fixture'ach. Pokaż, że test nie przechodzi.
3. **Implementacja** według wzorca w `lib/rules`: czysta funkcja + rejestracja w `registry.ts`. Nie zmieniaj innych reguł.
4. **Golden:** jeśli reguła łapie coś w danych zadania, zaktualizuj oczekiwania testu golden i wyjaśnij różnicę.
5. **Migracja:** jeśli potrzebna (np. nowy próg w tabeli), dodaj nowy plik migracji i test bazy.
6. **Weryfikacja:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:golden`. Pokaż wyniki.
7. **Dokumentacja:**
   - dopisz regułę do `docs/analiza.md` (sekcja reguł) albo do README („Zmiany względem analizy”);
   - dodaj wpis w `docs/DZIENNIK_DECYZJI.md`, jeśli podjąłem decyzje.
8. **Wdrożenie:**
   - commit `feat(rules): ...` i push (zapytaj przed pushem);
   - jeśli jest migracja: `pnpm supabase db push` przed wdrożeniem kodu;
   - sprawdź deploy na Vercel i uruchomienie reguł na produkcji; pokaż wynik.
