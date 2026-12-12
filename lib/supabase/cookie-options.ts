import type { CookieOptionsWithName } from "@supabase/ssr";
import { siteUrl } from "@/lib/site-url";

// Opcje cookies sesji i weryfikatora PKCE, wspólne dla klienta serwerowego i proxy (przegląd F2-2b, D2).
// Domyślnie @supabase/ssr ustawia httpOnly: false (pod klienta przeglądarkowego, którego nie mamy).
// HttpOnly: XSS nie odczyta refresh tokenu z document.cookie. Secure: przy https cookie nie poleci po http.
// maxAge zostaje domyślne: długość sesji kontroluje Supabase Auth.
export function sessionCookieOptions(): CookieOptionsWithName {
  return {
    httpOnly: true,
    secure: siteUrl().startsWith("https:"),
    sameSite: "lax",
    path: "/",
  };
}
