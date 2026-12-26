import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { BoltIcon, CarIcon, ChevronRightIcon, FuelIcon, PlusIcon } from "@/components/ui/icons";
import { buttonClass, cardClass } from "@/components/ui/styles";
import { listMyAlerts } from "@/lib/alerts/explanations";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { listMyReservations, type MyReservation } from "@/lib/reservations/queries";
import { PHASE_LABELS, PHASE_TONES, reservationPhase, type Phase } from "@/lib/reservations/status";
import { createClient } from "@/lib/supabase/server";
import { formatRange } from "@/lib/time";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Moje rezerwacje · Fleet Guard" };

const CTA: Partial<Record<Phase, string>> = { ready: "Odbierz", in_use: "Zwróć", overdue: "Zwróć" };

export default async function MyReservationsPage() {
  const viewer = await getViewer();
  if (!canDrive(viewer.role)) redirect("/zajetosc");

  const supabase = await createClient();
  const [active, history, myAlerts] = await Promise.all([
    listMyReservations(supabase, viewer.id, "active"),
    listMyReservations(supabase, viewer.id, "history"),
    listMyAlerts(supabase),
  ]);
  const toExplain = myAlerts.filter((a) => a.status === "open" && !a.body).length;
  const now = new Date();

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-7">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Moje rezerwacje</h1>
          <p className="mt-1 text-sm text-muted">Odbiór i zwrot auta z licznikiem.</p>
        </div>
        <Link href="/rezerwuj" className={buttonClass({ variant: "secondary" })}>
          <PlusIcon className="size-4" /> Nowa
        </Link>
      </div>

      {toExplain > 0 && (
        <Link href="/wyjasnienia" className={`${cardClass} flex min-h-14 items-center gap-3 p-3.5 hover:bg-raised`}>
          <Badge tone="warn">wyjaśnienia</Badge>
          <span className="flex-1 text-sm">
            <Nums>{`Alerty w okresie Twoich rezerwacji: ${toExplain}.`}</Nums> Możesz dodać wyjaśnienie.
          </span>
          <ChevronRightIcon className="size-4 text-faint" />
        </Link>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-muted">Aktualne i nadchodzące</h2>
        {active.length === 0 ? (
          <EmptyState
            icon={<CarIcon className="size-6" />}
            title="Nie masz aktywnych rezerwacji."
            action={
              <Link href="/rezerwuj" className={buttonClass()}>
                Zarezerwuj auto
              </Link>
            }
          >
            Rezerwacja zajmuje pół minuty: auto, termin i&nbsp;cel.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-3">
            {active.map((r) => (
              <ReservationRow key={r.id} reservation={r} now={now} />
            ))}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-muted">Historia</h2>
          <ul className="flex flex-col gap-2">
            {history.map((r) => (
              <ReservationRow key={r.id} reservation={r} now={now} compact />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ReservationRow({ reservation: r, now, compact = false }: { reservation: MyReservation; now: Date; compact?: boolean }) {
  const phase = reservationPhase(r.status, r.period.start, r.period.end, now, r.released_at);
  const cta = CTA[phase];
  return (
    <li>
      <Link
        href={`/moje/${r.id}`}
        className={`${cardClass} flex items-center gap-3 transition-colors hover:border-line-strong ${compact ? "p-3" : "p-4"} ${
          cta ? "border-accent/40" : ""
        }`}
      >
        <span className={`grid shrink-0 place-items-center rounded-xl bg-raised text-muted ${compact ? "size-9" : "size-11"}`}>
          {r.vehicle.kind === "ev" ? <BoltIcon className="size-4.5" /> : <FuelIcon className="size-4.5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{r.vehicle.name}</span>
            {!compact && <span className="font-mono text-xs text-faint">{r.vehicle.plate}</span>}
          </span>
          <span className="block text-sm text-muted">
            <Nums>{formatRange(r.period.start, r.period.end, now)}</Nums>
          </span>
          {!compact && <span className="block truncate text-sm text-faint">{r.purpose}</span>}
        </span>
        {cta ? (
          <span className="flex items-center gap-1 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-on-accent">{cta}</span>
        ) : (
          <>
            <Badge tone={PHASE_TONES[phase]}>{PHASE_LABELS[phase]}</Badge>
            <ChevronRightIcon className="size-4 text-faint" />
          </>
        )}
      </Link>
    </li>
  );
}
