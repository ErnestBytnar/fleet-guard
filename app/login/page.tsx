import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signInWithGoogle } from "@/app/auth/actions";
import { AlertIcon, CalendarIcon, ChevronRightIcon, GoogleIcon, KeyIcon, ShieldIcon } from "@/components/ui/icons";
import { SubmitButton } from "@/components/ui/submit-button";
import { LOGIN_ERRORS } from "@/lib/auth/login-error";
import { safeNextPath } from "@/lib/auth/safe-next-path";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Logowanie · Fleet Guard" };

const LoginQuery = z.object({
  error: z.enum(["denied", "failed"]).optional().catch(undefined),
  next: z.string().optional().catch(undefined),
});

// Co robi aplikacja, w trzech zdaniach. Opis zgodny z tym, co naprawdę egzekwuje baza (kolizje, licznik) i z zasadą,
// że alert dotyczy auta i okresu, nie osoby.
const FEATURES = [
  {
    Icon: CalendarIcon,
    title: "Rezerwacja w 30 sekund",
    text: "Widać od razu, które auto jest wolne. Nakładających się rezerwacji nie przepuści baza danych.",
  },
  {
    Icon: KeyIcon,
    title: "Odbiór i\u00a0zwrot z\u00a0licznikiem",
    text: "Stan licznika przy wydaniu i\u00a0zwrocie auta; cofnięty licznik zostanie odrzucony.",
  },
  {
    Icon: AlertIcon,
    title: "Rozbieżności do sprawdzenia",
    text: "Reguły porównują karty paliwowe i\u00a0dane Tesli z\u00a0rezerwacjami. Alert dotyczy auta i\u00a0okresu, nie osoby.",
  },
] as const;

// Strona startowa niezalogowanego (każdy adres bez sesji prowadzi tutaj). Tła dekoracyjne to gradienty CSS:
// bez obrazów i bez zapytań do zewnętrznych serwerów.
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
    <div className="relative isolate flex min-h-dvh flex-col overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-x-0 top-0 h-[34rem] bg-[radial-gradient(48rem_26rem_at_50%_-6rem,oklch(0.62_0.18_268/0.38),transparent_70%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] bg-[size:44px_44px] opacity-35 [mask-image:radial-gradient(ellipse_70%_50%_at_50%_0%,black,transparent)]" />
      </div>

      <header className="mx-auto flex w-full max-w-5xl items-center gap-2.5 px-6 pt-[calc(env(safe-area-inset-top)+1.25rem)]">
        <span className="grid size-9 place-items-center rounded-xl bg-linear-to-br from-accent to-accent-strong text-sm font-bold text-on-accent shadow-[0_0_32px_-6px_var(--color-accent)]">
          FG
        </span>
        <span className="font-semibold tracking-tight">Fleet Guard</span>
      </header>

      <main className="mx-auto grid w-full max-w-5xl flex-1 content-center gap-8 px-6 py-10 lg:grid-cols-[1.15fr_1fr] lg:gap-x-16 lg:gap-y-10">
        <section className="flex flex-col gap-5">
          <p className="inline-flex items-center gap-2 self-start rounded-full border border-line-strong bg-surface/70 px-3 py-1 text-xs text-muted backdrop-blur">
            <span className="size-1.5 rounded-full bg-ok" aria-hidden />3 auta spalinowe i&nbsp;Tesla Model 3
          </p>
          <h1 className="text-[2.1rem] leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl">
            Auta służbowe{" "}
            <span className="bg-linear-to-r from-accent via-[oklch(0.78_0.12_240)] to-ok bg-clip-text text-transparent">
              bez kolizji i&nbsp;bez zgadywania
            </span>
          </h1>
          <p className="max-w-xl text-pretty text-muted sm:text-lg">
            Rezerwacja, odbiór i&nbsp;zwrot auta z&nbsp;telefonu. Fleet Guard zestawia rezerwacje z&nbsp;tankowaniami, przejazdami
            i&nbsp;ładowaniami Tesli i&nbsp;pokazuje, co warto sprawdzić.
          </p>
        </section>

        <section
          aria-labelledby="login-title"
          className="flex flex-col gap-5 self-center rounded-3xl border border-line-strong/70 bg-surface/80 p-6 shadow-2xl shadow-black/40 backdrop-blur-xl lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:p-8"
        >
          <div className="flex flex-col gap-1.5">
            <h2 id="login-title" className="text-xl font-semibold tracking-tight">
              Zaloguj się
            </h2>
            <p className="text-sm text-muted">Kontem Google w domenie firmy albo z&nbsp;adresu, na który przyszło zaproszenie.</p>
          </div>

          {query.error && (
            <p role="alert" className="rounded-xl border border-warn/30 bg-warn-soft p-3.5 text-sm">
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

          <div className="-mb-2 border-t border-line pt-1">
            <Link
              href="/prywatnosc"
              className="group -mx-2 flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-sm text-muted hover:bg-raised hover:text-fg"
            >
              <ShieldIcon className="size-4.5 shrink-0 text-ok" />
              <span className="flex-1">Jakie dane zbiera aplikacja</span>
              <ChevronRightIcon className="size-4 text-faint group-hover:text-fg" />
            </Link>
          </div>
        </section>

        <ul className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
          {FEATURES.map(({ Icon, title, text }) => (
            <li key={title} className="flex gap-3.5 rounded-2xl border border-line bg-surface/50 p-4 backdrop-blur">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                <Icon className="size-4.5" />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{title}</span>
                <span className="text-sm text-muted">{text}</span>
              </span>
            </li>
          ))}
        </ul>
      </main>

      <footer className="mx-auto w-full max-w-5xl px-6 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] text-xs text-faint">
        Dostęp mają tylko pracownicy firmy i&nbsp;osoby zaproszone przez administratora.
      </footer>
    </div>
  );
}
