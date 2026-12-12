import { redirect } from "next/navigation";
import { signOut } from "@/app/auth/actions";
import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  // Kontrola na stronie, nie w proxy: getClaims() weryfikuje podpis tokenu (nigdy getSession()).
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/login");

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Fleet Guard</h1>
      <p className="text-slate-600">
        Zalogowano jako <span className="font-medium text-slate-900">{data.claims.email ?? "(brak adresu)"}</span>.
      </p>
      <form action={signOut}>
        <button
          type="submit"
          className="rounded-md border border-slate-300 px-4 py-2 font-medium hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          Wyloguj
        </button>
      </form>
    </main>
  );
}
