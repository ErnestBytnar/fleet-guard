import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { loginErrorPath } from "@/lib/auth/login-error";
import { safeNextPath } from "@/lib/auth/safe-next-path";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

// Powrót z Supabase Auth po logowaniu Google (przepływ PKCE). Supabase dokleja `code` albo, gdy odmówił
// Google lub hook before_user_created, parametry `error`, `error_code`, `error_description`.
const CallbackQuery = z.object({
  code: z.string().min(1).max(512).optional().catch(undefined),
  next: z.string().optional().catch(undefined),
  error: z.string().optional().catch(undefined),
});

export async function GET(request: NextRequest) {
  const origin = siteUrl();
  const query = CallbackQuery.parse(Object.fromEntries(request.nextUrl.searchParams));

  if (query.error) {
    // access_denied: odmowa hooka (403) albo przerwana zgoda w Google. Reszta (np. server_error przy awarii
    // albo timeoucie hooka) to błąd techniczny, nie informacja o braku dostępu.
    return redirect(`${origin}${loginErrorPath(query.error === "access_denied" ? "denied" : "failed")}`);
  }
  if (!query.code) {
    return redirect(`${origin}${loginErrorPath("failed")}`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(query.code);
  if (error) {
    // Bez szczegółów błędu w logu: mogą zawierać dane konta.
    console.warn("auth callback: code exchange failed", { code: error.code ?? "unknown" });
    return redirect(`${origin}${loginErrorPath("failed")}`);
  }

  return redirect(`${origin}${safeNextPath(query.next)}`);
}

function redirect(url: string): NextResponse {
  const response = NextResponse.redirect(url, { status: 303 });
  // Odpowiedź ustawia cookies sesji: żaden cache nie może jej przechować.
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
  return response;
}
