import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signInWithGoogle } from "@/app/auth/actions";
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
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Fleet Guard</h1>
        <p className="text-slate-600">Rezerwacja aut służbowych. Zaloguj się kontem Google.</p>
      </div>

      {query.error && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {LOGIN_ERRORS[query.error]}
        </p>
      )}

      <form action={signInWithGoogle}>
        <input type="hidden" name="next" value={next} />
        <button
          type="submit"
          className="w-full rounded-md bg-slate-900 px-4 py-3 font-medium text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          Zaloguj przez Google
        </button>
      </form>
    </main>
  );
}
