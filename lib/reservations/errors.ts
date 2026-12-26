// Kody błędów bazy (migracja F4, FGnnn i standardowe SQLSTATE) → komunikat dla użytkownika. Bez szczegółów
// technicznych i bez danych innych osób (np. poprzedni stan licznika to cudze dane, Z-03).

const MESSAGES: Record<string, string> = {
  FG001: "Rezerwacja nie może zaczynać się w przeszłości.",
  FG002: "Rezerwacja może trwać najwyżej 14 dni.",
  FG003: "Rezerwacja musi trwać co najmniej 15 minut.",
  FG004: "Masz już 5 aktywnych rezerwacji. Anuluj albo zakończ którąś, zanim dodasz kolejną.",
  FG005: "Tej zmiany nie da się zapisać.",
  FG006: "Zakończonej rezerwacji nie można zmienić. Poprawkę z komentarzem wprowadza inny administrator.",
  FG007: "Rezerwacja już się zaczęła: zamiast anulowania można ją zakończyć teraz.",
  FG008: "Rozpoczętą rezerwację można tylko skrócić.",
  FG009: "Tej rezerwacji nie można poprawić w obecnym stanie.",
  FG010: "Ta rezerwacja nie czeka na wydanie auta.",
  FG011: "Auto można odebrać najwcześniej 15 minut przed początkiem rezerwacji.",
  FG012: "Ta rezerwacja już się skończyła.",
  FG013: "Podaj stan licznika.",
  FG014: "Auto nie zostało jeszcze zwrócone po poprzedniej rezerwacji. Skontaktuj się z administratorem floty.",
  FG015: "Auto z tej rezerwacji nie jest wydane.",
  FG016: "Anulować można tylko rezerwację przed odebraniem auta.",
  FG017: "Auto jest wyłączone z użytku.",
  FG018: "Auto ma jeszcze wcześniejszą rezerwację. Odbierzesz je od początku swojej rezerwacji.",
  FG019: "Ta rezerwacja została zwolniona. Zarezerwuj auto ponownie.",
  FG020: "Tego odczytu licznika nie da się zapisać.",
  FG021:
    "Stan licznika jest niższy niż ostatnio zapisany dla tego auta. Sprawdź wpis. Jeśli licznik w aucie naprawdę " +
    "tyle pokazuje, skontaktuj się z administratorem floty: poprzedni odczyt mógł być błędny.",
  FG022: "Przyrost licznika jest nierealny (ponad 1000 km na dobę). Sprawdź wpis.",
  FG023: "Odczyt licznika nie może pochodzić z przyszłości.",
  FG024: "Zapisanego odczytu licznika nie da się zmienić. Błędny odczyt unieważnia administrator.",
  FG025: "Stan licznika jest wyższy niż odczyt zapisany później. Skontaktuj się z administratorem floty.",
  // FG030: wiersz importu CSV odrzucony; funkcja łapie go sama i zwraca w raporcie z numerem linii, więc tu tylko
  // na wypadek, gdyby wyjątek kiedyś wyszedł poza nią.
  FG026: "Kod już użyty: auto z tej rezerwacji zostało wydane.",
  FG027: "Kod jest nieważny. Poproś o pokazanie aktualnego kodu.",
  FG028: "Kod wygasł: działa 15 minut od pokazania. Poproś o pokazanie nowego kodu.",
  FG029: "Osoba z tej rezerwacji nie może już odebrać auta (konto wyłączone albo zmieniona rola).",
  FG032: "Dzienny limit nowych celów wyczerpany. Wybierz cel z listy albo spróbuj jutro.",
  FG033: "Alert ma nieprzeczytane wyjaśnienie osoby powiązanej. Przeczytaj je i zaznacz potwierdzenie.",
  FG034: "Limit eksportów: 3 na godzinę. Spróbuj później.",
  FG030: "Wiersz pliku ma błędne dane. Sprawdź plik i wgraj go ponownie.",
  FG031: "Auto ma przyszłą albo trwającą rezerwację albo jest wydane. Przenieś albo anuluj te rezerwacje (lista niżej), a wydane przyjmij w „Auta wydane”.",
  "22023": "Sprawdź wpisane wartości.",
  "23505": "Auto nie zostało jeszcze zwrócone po poprzedniej rezerwacji. Skontaktuj się z administratorem floty.",
  "23P01": "Auto jest zajęte w tym czasie.",
  "42501": "Nie masz uprawnień do tej operacji.",
  P0002: "Nie znaleziono tej rezerwacji.",
};

export const GENERIC_ERROR = "Nie udało się zapisać. Spróbuj ponownie za chwilę.";

export function dbErrorMessage(code: string | undefined | null): string {
  return (code && MESSAGES[code]) || GENERIC_ERROR;
}
