import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieOptions, withSessionMaxAge } from "./cookie-options";
import { supabaseEnv } from "./env";
import { PATH_HEADER } from "@/lib/auth/login-redirect";

// Odświeżenie sesji przed renderowaniem: wygasły token wymieniamy, a nowe cookies trafiają
// zarówno do żądania (widzą je Server Components), jak i do odpowiedzi (widzi je przeglądarka).
// To NIE jest kontrola dostępu: każda strona i Server Action sprawdza getClaims() samodzielnie
// (dokumentacja Next 16: matcher może po cichu pominąć ścieżkę albo Server Function).
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { url, publishableKey } = supabaseEnv();
  // D-046: ścieżka strony dla powrotu po logowaniu (getViewer → /login?next=…); nadpisuje wartość od klienta.
  request.headers.set(PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, publishableKey, {
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, withSessionMaxAge(options));
        }
        // Cache-Control/Expires/Pragma: odpowiedź z tokenem nie może trafić do cache CDN (inny użytkownik dostałby sesję).
        for (const [key, value] of Object.entries(headers)) {
          response.headers.set(key, value);
        }
      },
    },
  });

  // Między utworzeniem klienta a getClaims() nie może być żadnego kodu: getClaims() odświeża token.
  await supabase.auth.getClaims();

  // Zwracamy dokładnie ten obiekt, który zbudował setAll; inny zgubiłby odświeżone cookies.
  return response;
}
