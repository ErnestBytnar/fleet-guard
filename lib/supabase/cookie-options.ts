import type { CookieOptionsWithName } from "@supabase/ssr";
import { siteUrl } from "@/lib/site-url";

// Opcje cookies sesji i weryfikatora PKCE, wspólne dla klienta serwerowego i proxy (przegląd F2-2b, D2).
// Domyślnie @supabase/ssr ustawia httpOnly: false (pod klienta przeglądarkowego, którego nie mamy).
// HttpOnly: XSS nie odczyta refresh tokenu z document.cookie. Secure: przy https cookie nie poleci po http.
export function sessionCookieOptions(): CookieOptionsWithName {
  return {
    httpOnly: true,
    secure: siteUrl().startsWith("https:"),
    sameSite: "lax",
    path: "/",
  };
}

// Długość życia cookies: 14 dni (przegląd F2-3, W4). @supabase/ssr przy zapisie zawsze nadpisuje maxAge
// na 400 dni, ignorując cookieOptions.maxAge (sprawdzone w dist/main/cookies.js), więc limit wymuszamy w setAll.
// Plan Free nie ma limitu sesji (refresh token z rotacją żyje bez końca), więc bez tego logowanie trwałoby
// w praktyce na stałe, np. na wspólnym komputerze. Biblioteka zapisuje cookie tylko przy zmianie wartości
// (odświeżenie tokenu, co najmniej co godzinę aktywności), więc okno przesuwa się przy używaniu aplikacji.
// Nie zastępuje unieważnienia sesji po stronie serwera (wyłączenie konta: is_active, F3).
export const SESSION_COOKIE_MAX_AGE_S = 14 * 24 * 60 * 60;

// Usunięcie cookie (maxAge 0) przechodzi bez zmian; każdy zapis dostaje najwyżej 14 dni.
export function withSessionMaxAge<T extends { maxAge?: number }>(options: T | undefined): T & { maxAge: number } {
  const maxAge = options?.maxAge;
  const capped = maxAge === undefined || maxAge > SESSION_COOKIE_MAX_AGE_S ? SESSION_COOKIE_MAX_AGE_S : maxAge;
  return { ...(options as T), maxAge: capped };
}
