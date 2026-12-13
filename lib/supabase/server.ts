import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { sessionCookieOptions, withSessionMaxAge } from "./cookie-options";
import { supabaseEnv } from "./env";

// Klient z sesją użytkownika dla Server Components, Server Actions i route handlerów.
// Nowy klient na każde żądanie: nigdy nie współdzielimy go między użytkownikami.
// Autoryzacja: supabase.auth.getClaims() albo getUser(), nigdy getSession() (.claude/rules/app.md).
export async function createClient() {
  const cookieStore = await cookies();
  const { url, publishableKey } = supabaseEnv();

  return createServerClient(url, publishableKey, {
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, withSessionMaxAge(options));
          }
        } catch {
          // Server Component nie może zapisywać cookies. Sesję odświeża wtedy proxy.ts.
        }
      },
    },
  });
}
