import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ChevronRightIcon, KeyIcon } from "@/components/ui/icons";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { vehicleNow } from "@/lib/reservations/availability";
import { parseKm } from "@/lib/reservations/cost-hint";
import { lastPurposes } from "@/lib/reservations/input";
import { getBusyPeriods, lastOwnReservation, listMyReservations, listPurposes, listVehicles } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { signedPhotoUrls } from "@/lib/vehicles/queries";
import { addDays, dayBounds, formatMoment, formatRange, formatTime, nextQuarterHour, warsawDate } from "@/lib/time";
import { ReservationForm, type VehicleOption } from "./reservation-form";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Rezerwacja · Fleet Guard" };

const Query = z.object({
  auto: z.guid().optional().catch(undefined),
  data: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
  km: z.string().optional().catch(undefined), // D-058: porównanie kosztu bez JS
});

const HORIZON_DAYS = 14;

function untilLabel(until: Date, now: Date): string {
  return warsawDate(until) === warsawDate(now) ? formatTime(until) : formatMoment(until, now);
}

export default async function ReservePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (!canDrive(viewer.role)) redirect("/zajetosc");
  const query = Query.parse(await searchParams);

  const supabase = await createClient();
  const now = new Date();
  const today = warsawDate(now);
  const [windowEnd] = dayBounds(addDays(today, HORIZON_DAYS));

  const [vehicles, busy, purposes, active, last] = await Promise.all([
    listVehicles(supabase),
    getBusyPeriods(supabase, now, windowEnd),
    listPurposes(supabase),
    listMyReservations(supabase, viewer.id, "active"),
    lastOwnReservation(supabase, viewer.id),
  ]);

  // D-044: zdjęcia aut z prywatnego bucketu przez podpisane adresy (1 h).
  const photos = await signedPhotoUrls(supabase, vehicles.map((v) => v.photoPath));
  const options: VehicleOption[] = vehicles.map((v) => {
    const state = vehicleNow(busy, v.id, now);
    return {
      ...v,
      photoUrl: v.photoPath ? photos.get(v.photoPath) : undefined,
      status:
        state.kind === "free"
          ? { tone: "ok", label: "Wolne" }
          : state.kind === "free_until"
            ? { tone: "warn", label: `Wolne do ${untilLabel(state.until, now)}` }
            : { tone: "busy", label: `Zajęte do ${untilLabel(state.until, now)}` },
    };
  });

  // Rezerwacja „na teraz” (wydana albo do odebrania): skrót do wydania lub zwrotu nad formularzem.
  const current = active.find(
    (r) => r.status === "in_use" || (r.period.start.getTime() - 15 * 60_000 <= now.getTime() && now < r.period.end),
  );
  const start = nextQuarterHour(now);
  // „Jak ostatnio” (ulepszenie 5): auto (jeśli nadal w użyciu) i cele, które są dziś na liście.
  const lastVehicle = last ? vehicles.find((v) => v.id === last.vehicleId) : undefined;
  const again = last ? { vehicleId: lastVehicle?.id, vehicleName: lastVehicle?.name, purposes: lastPurposes(last.purpose, purposes) } : undefined;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Zarezerwuj auto</h1>
        <p className="mt-1 text-sm text-muted">Wybierz auto, termin i cel. Zajętość widzą wszyscy, bez nazwisk.</p>
      </div>

      {current && (
        <Link
          href={`/moje/${current.id}`}
          className="flex items-center gap-3 rounded-card border border-accent/40 bg-accent-soft p-4 hover:border-accent"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-on-accent">
            <KeyIcon />
          </span>
          <span className="flex-1">
            <span className="block font-medium">
              {current.status === "in_use" ? `Masz auto: ${current.vehicle.name}` : `Do odebrania: ${current.vehicle.name}`}
            </span>
            <span className="block text-sm text-muted">
              <Nums>{formatRange(current.period.start, current.period.end, now)}</Nums> ·{" "}
              {current.status === "in_use" ? "zwróć z licznikiem" : "odbierz z licznikiem"}
            </span>
          </span>
          <ChevronRightIcon className="size-5 text-muted" />
        </Link>
      )}

      {options.length === 0 ? (
        <p className="text-muted">Brak aut do rezerwacji.</p>
      ) : (
        <ReservationForm
          vehicles={options}
          busy={busy.map((b) => ({ vehicleId: b.vehicleId, start: b.start.toISOString(), end: b.end.toISOString() }))}
          purposes={purposes}
          nowIso={now.toISOString()}
          today={today}
          defaultStart={start}
          initialVehicleId={options.some((v) => v.id === query.auto) ? query.auto : undefined}
          initialDate={query.data && query.data >= today ? query.data : undefined}
          initialKm={parseKm(query.km) ?? undefined}
          again={again && (again.vehicleId || again.purposes.length > 0) ? again : undefined}
        />
      )}
    </div>
  );
}
