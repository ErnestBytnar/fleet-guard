import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signInWithGoogle } from "@/app/auth/actions";
import { buttonClass } from "@/components/ui/styles";
import { LOGIN_ERRORS } from "@/lib/auth/login-error";
import { safeNextPath } from "@/lib/auth/safe-next-path";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Logowanie · Fleet Guard" };

const LoginQuery = z.object({
  error: z.enum(["denied", "failed"]).optional().catch(undefined),
  next: z.string().optional().catch(undefined),
});

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = LoginQuery.parse(await searchParams);
  const next = safeNextPath(query.next);

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims) redirect(next);

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 p-6">
      <div className="flex flex-col gap-4">
        <span className="grid size-12 place-items-center rounded-xl bg-accent text-lg font-bold text-on-accent">FG</span>
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">Fleet Guard</h1>
          <p className="text-muted">Rezerwacja aut służbowych. Zaloguj się firmowym kontem Google.</p>
        </div>
      </div>

      {query.error && (
        <p role="alert" className="rounded-xl border border-warn/30 bg-warn-soft p-3.5 text-sm">
          {LOGIN_ERRORS[query.error]}
        </p>
      )}

      <form action={signInWithGoogle}>
        <input type="hidden" name="next" value={next} />
        <button type="submit" className={buttonClass({ size: "lg", block: true })}>
          Zaloguj przez Google
        </button>
      </form>

      <Link href="/prywatnosc" className="-mt-4 flex min-h-11 items-center justify-center text-sm text-muted underline-offset-4 hover:text-fg hover:underline">
        Jakie dane zbiera aplikacja
      </Link>
    </main>
  );
}
