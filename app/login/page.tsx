import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signInWithGoogle } from "@/app/auth/actions";
import { GoogleIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { LOGIN_ERRORS } from "@/lib/auth/login-error";
import { safeNextPath } from "@/lib/auth/safe-next-path";
import { createClient } from "@/lib/supabase/server";
import { Odometer } from "./odometer";

export const metadata: Metadata = { title: "Logowanie · Fleet Guard" };

const LoginQuery = z.object({
  error: z.enum(["denied", "failed"]).optional().catch(undefined),
  next: z.string().optional().catch(undefined),
});

const linkClass =
  "inline-flex min-h-11 items-center text-sm text-muted underline decoration-line-strong underline-offset-4 hover:text-fg hover:decoration-fg";

function Brand() {
  return (
    <p className="flex items-center gap-2 font-mono text-xs tracking-[0.12em] text-muted">
      <span className="size-1.5 rounded-full bg-amber" aria-hidden />
      FLEET GUARD
    </p>
  );
}

// Strona startowa niezalogowanego (każdy adres bez sesji prowadzi tutaj), motyw „Licznik”. Bez danych, także
// przykładowych: licznik to dekoracja. Region i strefa czasu to fakty z konfiguracji (Supabase eu-west-1, Vercel dub1;
// czas Europe/Warsaw, lib/time). Telefon: logowanie na dole ekranu, w zasięgu kciuka. Komputer: dwie kolumny, pasek
// u góry i stopka.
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
    <div className="flex min-h-dvh flex-col">
      <header className="lg:border-b lg:border-line">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 pt-[calc(env(safe-area-inset-top)+1.75rem)] lg:px-10 lg:py-5">
          <Brand />
          <dl className="hidden gap-5 font-mono text-[0.6875rem] text-faint lg:flex">
            <div className="flex gap-1.5">
              <dt>region</dt>
              <dd className="text-muted">UE</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>czas</dt>
              <dd className="text-muted">Europe/Warsaw</dd>
            </div>
          </dl>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 pb-[calc(env(safe-area-inset-bottom)+2rem)] lg:grid lg:grid-cols-[1.35fr_1fr] lg:p-0">
        <section className="mt-16 flex flex-col lg:mt-0 lg:justify-center lg:px-10 lg:py-14">
          <Odometer />
          <h1 className="mt-10 text-2xl leading-tight font-medium tracking-tight lg:mt-11 lg:max-w-md lg:text-[1.75rem]">
            Auta służbowe. Rezerwacje i&nbsp;przebieg.
          </h1>
          <p className="mt-2.5 max-w-md leading-relaxed text-muted">
            Zarezerwuj auto, odbierz je i&nbsp;zwróć. Stan licznika, tankowania i&nbsp;ładowania trafiają do rejestru.
          </p>
        </section>

        <section
          aria-labelledby="login-title"
          className="mt-auto flex flex-col pt-10 lg:mt-0 lg:justify-center lg:border-l lg:border-line lg:px-10 lg:py-14"
        >
          <h2 id="login-title" className="sr-only font-mono text-[0.6875rem] tracking-[0.1em] text-faint lg:not-sr-only lg:mb-4">
            LOGOWANIE
          </h2>

          {query.error && (
            <p role="alert" className="mb-4 rounded-xl border border-warn/30 bg-warn-soft p-3.5 text-sm">
              {LOGIN_ERRORS[query.error]}
            </p>
          )}

          <form action={signInWithGoogle}>
            <input type="hidden" name="next" value={next} />
            <SubmitButton variant="inverse" pendingLabel="Przekierowanie do Google…">
              <GoogleIcon />
              Zaloguj przez Google
            </SubmitButton>
          </form>

          <p className="mt-3.5 hidden text-sm leading-relaxed text-faint lg:block">Dostęp tylko dla kont firmowych i&nbsp;zaproszonych osób.</p>

          <div className="mt-2 flex justify-center lg:mt-1 lg:justify-start">
            <Link href="/prywatnosc" className={linkClass}>
              Jakie dane zbiera aplikacja
            </Link>
          </div>

          <p className="mt-4 flex justify-center gap-2 font-mono text-[0.6875rem] text-faint lg:hidden">
            <span>konto Google</span>
            <span aria-hidden>·</span>
            <span>dane w UE</span>
          </p>
        </section>
      </main>

      <footer className="hidden border-t border-line lg:block">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-10 py-4 font-mono text-[0.6875rem] text-faint">
          <span>© Fleet Guard</span>
          <Link href="/prywatnosc" className="underline decoration-line-strong underline-offset-4 hover:text-fg">
            prywatność
          </Link>
        </div>
      </footer>
    </div>
  );
}
