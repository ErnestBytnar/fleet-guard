"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { loginErrorPath } from "@/lib/auth/login-error";
import { safeNextPath } from "@/lib/auth/safe-next-path";
import { siteUrl } from "@/lib/site-url";
import { createClient } from "@/lib/supabase/server";

const SignInInput = z.object({
  next: z.string().max(1024).optional().catch(undefined),
});

// Start logowania Google. Weryfikator PKCE trafia do cookie (createClient z next/headers), a przeglądarka
// idzie do Supabase Auth i dalej do Google. Bez parametru `hd` (D-027 A): zaproszenia dopuszczają adresy
// spoza domeny firmy, a o dostępie i tak decyduje hook before_user_created.
export async function signInWithGoogle(formData: FormData): Promise<never> {
  const input = SignInInput.parse({ next: formData.get("next") ?? undefined });
  const next = safeNextPath(input.next);

  const callback = new URL("/auth/callback", siteUrl());
  if (next !== "/") callback.searchParams.set("next", next);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callback.toString() },
  });

  if (error || !data.url) {
    console.warn("auth: signInWithOAuth failed", { code: error?.code ?? "no_url" });
    redirect(loginErrorPath("failed"));
  }
  redirect(data.url);
}

// Wylogowanie (POST przez Server Action; Next sprawdza nagłówek Origin, więc obca strona go nie wywoła).
// Zakres local: kończy tylko sesję z tego urządzenia; pozostałe urządzenia użytkownika zostają zalogowane.
export async function signOut(): Promise<never> {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
