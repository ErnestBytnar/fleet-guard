// Stałe kody błędów logowania przekazywane w adresie /login?error=…
// Strona pokazuje tekst przypisany do kodu; nigdy nie przepisujemy error_description z adresu (D-027 C),
// bo ten tekst może ustawić każdy, kto podsunie link.
export const LOGIN_ERRORS = {
  // error=access_denied z Supabase Auth: odmowa hooka (403) albo przerwana zgoda w Google.
  denied:
    "Nie udało się zalogować tym kontem. Aplikacja jest dostępna tylko dla kont firmowych i osób zaproszonych. " +
    "Jeśli to pomyłka, skontaktuj się z administratorem.",
  // Błąd techniczny: inny kod error (np. server_error), brak lub nieważny kod, nieudana wymiana kodu na sesję,
  // błąd przy starcie logowania.
  failed: "Logowanie nie powiodło się. Spróbuj ponownie.",
} as const;

export type LoginErrorCode = keyof typeof LOGIN_ERRORS;

export function loginErrorPath(code: LoginErrorCode): string {
  return `/login?error=${code}`;
}
