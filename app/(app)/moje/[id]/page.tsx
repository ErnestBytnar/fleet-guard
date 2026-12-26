import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { BoltIcon, ChevronLeftIcon, FuelIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { getMyReservation } from "@/lib/reservations/queries";
import { CHECKOUT_EARLY_MS, isStarted, PHASE_LABELS, PHASE_TONES, phaseActions, reservationPhase } from "@/lib/reservations/status";
import { createClient } from "@/lib/supabase/server";
import { formatMoment, formatRange, formatTime } from "@/lib/time";
import { CancelForm, OdometerForm } from "./action-forms";
import { HandoverQr } from "./handover-qr";
import { Nums } from "@/components/ui/nums";
import { odometerRequired } from "@/lib/vehicles/odometer";

export const metadata: Metadata = { title: "Rezerwacja · Fleet Guard" };

const Params = z.object({ id: z.guid() });
const Flash = z.object({
  zapisano: z.literal("1").optional().catch(undefined),
  wydano: z.literal("1").optional().catch(undefined),
  zwrocono: z.literal("1").optional().catch(undefined),
  anulowano: z.literal("1").optional().catch(undefined),
});

const km = (value: number) => `${new Intl.NumberFormat("pl-PL").format(value)} km`;

export default async function ReservationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getViewer();
  if (!canDrive(viewer.role)) redirect("/zajetosc");
  const parsed = Params.safeParse(await params);
  if (!parsed.success) notFound();
  const flash = Flash.parse(await searchParams);

  const supabase = await createClient();
  const reservation = await getMyReservation(supabase, viewer.id, parsed.data.id);
  if (!reservation) notFound();

  const now = new Date();
  const { period, vehicle, usage } = reservation;
  const phase = reservationPhase(reservation.status, period.start, period.end, now, reservation.released_at);
  const actions = phaseActions(phase);
  const readings = (usage?.readings ?? []).filter((r) => !r.voided_at).sort((a, b) => a.read_at.getTime() - b.read_at.getTime());
  // check_out i check_in zapisują odczyt z tą samą chwilą (now() transakcji) co wydanie i zwrot.
  const readingAt = (at: Date | null | undefined) => (at ? readings.find((r) => r.read_at.getTime() === at.getTime()) : undefined);
  const outKm = readingAt(usage?.checked_out_at);
  const inKm = readingAt(usage?.checked_in_at);

  const checkInNote =
    phase === "in_use"
      ? `Zwrot teraz skróci rezerwację do ${formatTime(now)} i zwolni auto dla innych.`
      : phase === "overdue"
        ? `Rezerwacja skończyła się ${formatMoment(period.end, now)}. Zwrot po czasie zostanie zapisany z rzeczywistą godziną.`
        : undefined;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/moje" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Moje rezerwacje
      </Link>

      {reservation.correction_reason && reservation.corrected_at && (
        // D-048: zmiana przez administratora (przeniesienie, anulowanie, skrócenie) z powodem.
        <Notice tone="info" title="Administrator zmienił tę rezerwację.">
          {reservation.correction_reason} · <Nums>{formatMoment(reservation.corrected_at, now)}</Nums>
        </Notice>
      )}
      {flash.zapisano && <Notice tone="success" title="Zarezerwowano." />}
      {flash.wydano && <Notice tone="success" title="Auto odebrane. Szerokiej drogi." />}
      {flash.zwrocono && <Notice tone="success" title="Auto zwrócone. Dziękujemy." />}
      {flash.anulowano && (
        // D-039, D-041: rozpoczęta (od 30 min przed początkiem) nie jest anulowana, tylko zwolniona (skrócona).
        <Notice tone="success" title={reservation.status === "cancelled" ? "Rezerwacja anulowana." : "Rezerwacja zwolniona. Auto jest wolne dla innych."} />
      )}

      <section className={`${cardClass} flex flex-col gap-4 p-5`}>
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-muted">
            {vehicle.kind === "ev" ? <BoltIcon /> : <FuelIcon />}
          </span>
          <div className="flex-1">
            <h1 className="text-lg font-semibold leading-tight">{vehicle.name}</h1>
            <p className="font-mono text-xs text-faint">{vehicle.plate}</p>
          </div>
          <Badge tone={PHASE_TONES[phase]}>{PHASE_LABELS[phase]}</Badge>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-sm">
          <dt className="text-muted">Termin</dt>
          <dd>
            <Nums>{formatRange(period.start, period.end, now)}</Nums>
          </dd>
          <dt className="text-muted">Cel</dt>
          <dd className="break-words">{reservation.purpose}</dd>
          {usage && (
            <>
              <dt className="text-muted">Odebrane</dt>
              <dd>
                <Nums>{formatMoment(usage.checked_out_at, now)}</Nums>
                {outKm && <span className="text-muted"> · <span className="tabular">{km(outKm.km)}</span></span>}
              </dd>
            </>
          )}
          {usage?.checked_in_at && (
            <>
              <dt className="text-muted">Zwrócone</dt>
              <dd>
                <Nums>{formatMoment(usage.checked_in_at, now)}</Nums>
                {inKm && <span className="text-muted"> · <span className="tabular">{km(inKm.km)}</span></span>}
              </dd>
            </>
          )}
          {outKm && inKm && (
            <>
              <dt className="text-muted">Przejechane</dt>
              <dd className="tabular">{km(inKm.km - outKm.km)}</dd>
            </>
          )}
        </dl>
      </section>

      {actions.includes("check_out") && (
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-4 font-semibold">Odbiór auta</h2>
          <OdometerForm reservationId={reservation.id} mode="check_out" requireKm={odometerRequired(vehicle.kind)} />
          <div className="mt-5 border-t border-line pt-5">
            <p className="mb-3 text-sm text-muted">Auto wydaje administrator? Pokaż mu kod, licznik wpisze on.</p>
            <HandoverQr reservationId={reservation.id} />
          </div>
        </section>
      )}

      {actions.includes("check_in") && (
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-4 font-semibold">Zwrot auta</h2>
          <OdometerForm reservationId={reservation.id} mode="check_in" requireKm={odometerRequired(vehicle.kind)} note={checkInNote} />
        </section>
      )}

      {phase === "upcoming" && (
        <Notice tone="info" title={`Odbiór możliwy od ${formatMoment(new Date(period.start.getTime() - CHECKOUT_EARLY_MS), now)}.`}>
          Przy odbiorze wpiszesz stan licznika.
        </Notice>
      )}
      {phase === "missed" && !flash.anulowano && <Notice tone="warning" title="Rezerwacja minęła bez odbioru auta." />}

      {actions.includes("cancel") && <CancelForm reservationId={reservation.id} started={isStarted(period.start, now)} />}
    </div>
  );
}
