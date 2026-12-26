import type { Metadata } from "next";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { BoltIcon, FuelIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { HandoverToken } from "@/lib/handover/qr";
import { createClient } from "@/lib/supabase/server";
import { formatRange, parseTstzRange } from "@/lib/time";
import { HandoverForm } from "./handover-form";
import { odometerRequired } from "@/lib/vehicles/odometer";

export const metadata: Metadata = { title: "Wydanie auta · Fleet Guard", referrer: "no-referrer" };

// Ekran po zeskanowaniu kodu QR (D-043). Tylko admin: rolę sprawdza też handover_preview i check_out_by_token.
// Niezalogowanego przekierowuje getViewer (logowanie); pracownik i księgowość widzą tylko komunikat.

const Preview = z.object({
  status: z.enum(["ready", "used", "expired", "blocked", "invalid"]),
  person: z.string().nullable(),
  vehicle_name: z.string().nullable(),
  vehicle_plate: z.string().nullable(),
  vehicle_kind: z.enum(["ice", "ev"]).nullable(),
  period: z.string().nullable(),
});

const Flash = z.object({ wydano: z.literal("1").optional().catch(undefined) });

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Wydanie auta</h1>
      {children}
    </div>
  );
}

export default async function HandoverPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") {
    return (
      <Shell>
        <Notice tone="warning" title="Ten kod skanuje administrator floty.">
          Auto odbierzesz sam w „Moje rezerwacje”.
        </Notice>
      </Shell>
    );
  }

  const token = HandoverToken.safeParse((await params).token);
  const flash = Flash.parse(await searchParams);
  if (!token.success) {
    return (
      <Shell>
        <Notice tone="error" title="Kod jest nieważny." />
      </Shell>
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("handover_preview", { p_token: token.data });
  const parsed = z.array(Preview).length(1).safeParse(data);
  if (error || !parsed.success) {
    console.warn("handover: preview failed", { code: error?.code ?? "parse" });
    return (
      <Shell>
        <Notice tone="error" title="Nie udało się sprawdzić kodu. Spróbuj ponownie." />
      </Shell>
    );
  }
  const p = parsed.data[0]!;
  if (p.status === "invalid" || !p.period || !p.vehicle_kind) {
    return (
      <Shell>
        <Notice tone="error" title="Kod jest nieważny.">Poproś o pokazanie aktualnego kodu (nowy unieważnia poprzedni).</Notice>
      </Shell>
    );
  }

  const now = new Date();
  const period = parseTstzRange(p.period);

  return (
    <Shell>
      {flash.wydano && p.status === "used" ? (
        <Notice tone="success" title="Auto wydane." />
      ) : p.status === "used" ? (
        <Notice tone="warning" title="Kod już użyty.">Auto z tej rezerwacji zostało już wydane.</Notice>
      ) : p.status === "expired" ? (
        <Notice tone="warning" title="Kod wygasł.">
          Kod działa 15 minut od pokazania i tylko w czasie odbioru. Poproś o nowy kod w „Moje”; jeśli rezerwacja jest
          anulowana albo zwolniona, auta z niej nie wydasz.
        </Notice>
      ) : p.status === "blocked" ? (
        <Notice tone="error" title="Tej osobie nie można wydać auta.">
          Konto jest wyłączone albo ma rolę bez prawa jazdy (np. księgowość). Sprawdź w „Użytkownikach”.
        </Notice>
      ) : null}

      <section className={`${cardClass} flex flex-col gap-4 p-5`}>
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-muted">
            {p.vehicle_kind === "ev" ? <BoltIcon /> : <FuelIcon />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold leading-tight">{p.vehicle_name}</p>
            <p className="font-mono text-xs text-faint">{p.vehicle_plate}</p>
          </div>
          <Badge tone={p.status === "ready" ? "ok" : "muted"}>{p.status === "ready" ? "Do wydania" : "Nieaktywny"}</Badge>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-sm">
          <dt className="text-muted">Osoba</dt>
          <dd className="break-words">{p.person}</dd>
          <dt className="text-muted">Termin</dt>
          <dd>
            <Nums>{formatRange(period.start, period.end, now)}</Nums>
          </dd>
        </dl>
      </section>

      {p.status === "ready" && (
        <section className={`${cardClass} p-5`}>
          <HandoverForm token={token.data} requireKm={odometerRequired(p.vehicle_kind)} />
        </section>
      )}
    </Shell>
  );
}
