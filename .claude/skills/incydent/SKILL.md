---
name: incydent
description: Procedura obsługi zgłoszenia incydentu albo błędu bezpieczeństwa w aplikacji - ocena, odtworzenie testem, poprawka, wdrożenie, notatka. Uruchamiana ręcznie.
argument-hint: "[opis zgłoszenia]"
disable-model-invocation: true
---
Zgłoszenie: $ARGUMENTS

1. **Ocena, bez kodu:**
   - co się dzieje, jaki jest skutek, kogo dotyczy, czy dane są zagrożone teraz;
   - propozycja natychmiastowego ograniczenia skutków (np. wyłączenie funkcji, rotacja sekretu, blokada konta).

   Zatrzymaj się i poczekaj na moją decyzję.
2. **Odtworzenie:** test (pgTAP, API albo jednostkowy), który pokazuje problem. Pokaż, że jest czerwony.
3. **Poprawka:** minimalna, bez refaktoryzacji przy okazji.
4. **Weryfikacja:**
   - test zielony;
   - pełny zestaw testów, typecheck i lint;
   - meta-testy bazy, jeśli zmiana dotyczy uprawnień.
5. **Podobne miejsca:** czy ta sama klasa błędu występuje gdzie indziej? Tylko raport, bez zmian.
6. **Wdrożenie:**
   - migracja (`pnpm supabase db push`, zapytaj przed uruchomieniem), potem kod;
   - test dymny na produkcji.
7. **Notatka** w `docs/incydenty/RRRR-MM-DD-tytul.md`: oś czasu, przyczyna, poprawka, test, co dalej.
   Jeśli zmienia się model zagrożeń, dopisz to do `SECURITY.md`.
