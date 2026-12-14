import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { BoltIcon, FuelIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { dayBlocks, dayPosition, sameRange } from "@/lib/reservations/availability";
import { getBusyPeriods, listMyPeriodsInWindow, listVehicles } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { addDays, dayBounds, formatDayLabel, formatRange, formatTime, localToInstant, warsawDate } from "@/lib/time";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Zajętość aut · Fleet Guard" };

const DAYS = 14;
const Query = z.object({
  dzien: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .catch(undefined),
});

// Zajętość wszystkich aut na wybrany dzień: tylko auto i czas (vehicle_availability(), wymaganie 8). Własne
// rezerwacje oznaczone „Twoja” na podstawie własnych danych; cudzych osób, celów ani liczników tu nie ma.
export default async function AvailabilityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  const driver = canDrive(viewer.role);
  const query = Query.parse(await searchParams);

  const now = new Date();
  const today = warsawDate(now);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i));
  const day = query.dzien && days.includes(query.dzien) ? query.dzien : today;
  const [dayStart, dayEnd] = dayBounds(day);

  const supabase = await createClient();
  const [vehicles, busy, mine] = await Promise.all([
    listVehicles(supabase),
    getBusyPeriods(supabase, dayStart, dayEnd),
    driver ? listMyPeriodsInWindow(supabase, viewer.id, dayStart, dayEnd) : Promise.resolve([]),
  ]);

  const nowPos = dayPosition(now, dayStart, dayEnd);
  const ticks = ["06:00", "12:00", "18:00"].map((time) => {
    const local = localToInstant(day, time);
    return { time, pos: local.ok ? dayPosition(local.instant, dayStart, dayEnd) : null };
  });
  const hours = Math.round((dayEnd.getTime() - dayStart.getTime()) / 3_600_000);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Zajętość aut</h1>
        <p className="mt-1 text-sm text-muted">Kiedy auta są zajęte. Bez nazwisk i celów wyjazdów.</p>
      </div>

      <nav aria-label="Dzień" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
        <ul className="flex w-max gap-2">
          {days.map((d) => {
            const active = d === day;
            return (
              <li key={d}>
                <Link
                  href={d === today ? "/zajetosc" : `/zajetosc?dzien=${d}`}
                  aria-current={active ? "date" : undefined}
                  className={`flex min-h-11 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
                    active ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
                  }`}
                >
                  <Nums>{formatDayLabel(d, today)}</Nums>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {hours !== 24 && (
        <p className="text-sm text-warn">
          <Nums>
            {`Tej nocy zmiana czasu: doba trwa ${hours} h (${hours > 24 ? "godzina 02:00–03:00 występuje dwa razy" : "godzina 02:00–03:00 nie istnieje"}).`}
          </Nums>
        </p>
      )}

      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted" aria-label="Legenda">
        <li className="flex items-center gap-2">
          <span className="h-3 w-5 rounded bg-line-strong" aria-hidden /> zajęte
        </li>
        {driver && (
          <li className="flex items-center gap-2">
            <span className="h-3 w-5 rounded bg-accent" aria-hidden /> Twoja rezerwacja
          </li>
        )}
        <li className="flex items-center gap-2">
          <span className="h-3 w-0.5 bg-warn" aria-hidden /> teraz
        </li>
      </ul>

      <div className={`${cardClass} flex flex-col divide-y divide-line`}>
        {/* Oś ma ten sam układ co wiersze niżej: na telefonie pasek na całą szerokość, na komputerze kolumna nazwy
            i niewidoczna kolumna „Rezerwuj”, żeby etykiety godzin stały dokładnie nad podziałką pasków. */}
        <div className="flex px-4 py-2.5 text-xs text-faint sm:items-center sm:gap-4" aria-hidden>
          <span className="hidden sm:block sm:w-40 sm:shrink-0" />
          <div className="tabular relative h-4 flex-1">
            <span className="absolute left-0">00</span>
            {ticks.map((t) => t.pos !== null && (
              <span key={t.time} className="absolute -translate-x-1/2" style={{ left: `${t.pos}%` }}>
                {t.time.slice(0, 2)}
              </span>
            ))}
            <span className="absolute right-0">24</span>
          </div>
          {driver && <span className="invisible hidden px-2.5 text-xs font-medium sm:block">Rezerwuj</span>}
        </div>

        {vehicles.map((v) => {
          const blocks = dayBlocks(busy, v.id, dayStart, dayEnd);
          const own = (b: (typeof blocks)[number]) => mine.some((m) => sameRange(m, { vehicleId: v.id, start: b.start, end: b.end }));
          const label = (b: (typeof blocks)[number]) =>
            b.clippedStart || b.clippedEnd ? formatRange(b.start, b.end, now) : `${formatTime(b.start)}–${formatTime(b.end)}`;
          return (
            <div key={v.id} className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex items-center gap-2.5 sm:w-40 sm:shrink-0">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-raised text-muted">
                  {v.kind === "ev" ? <BoltIcon className="size-4" /> : <FuelIcon className="size-4" />}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-sm font-medium">{v.name}</span>
                  <span className="block font-mono text-xs text-faint">{v.plate}</span>
                </span>
                {driver && (
                  <Link
                    href={`/rezerwuj?auto=${v.id}${day === today ? "" : `&data=${day}`}`}
                    className="-my-2 flex min-h-11 items-center rounded-lg px-3 text-xs font-medium text-accent hover:bg-accent-soft sm:hidden"
                  >
                    Rezerwuj
                  </Link>
                )}
              </div>

              <div className="flex flex-1 flex-col gap-1.5">
                <div className="relative h-8 overflow-hidden rounded-lg bg-raised" aria-hidden>
                  {ticks.map((t) => t.pos !== null && (
                    <span key={t.time} className="absolute inset-y-0 w-px bg-line" style={{ left: `${t.pos}%` }} />
                  ))}
                  {blocks.map((b) => (
                    <span
                      key={b.start.toISOString()}
                      className={`absolute inset-y-1 rounded-md ${own(b) ? "bg-accent" : "bg-line-strong"} ${b.clippedStart ? "rounded-l-none" : ""} ${b.clippedEnd ? "rounded-r-none" : ""}`}
                      style={{ left: `${b.left}%`, width: `max(${b.width}%, 4px)` }}
                    />
                  ))}
                  {nowPos !== null && <span className="absolute inset-y-0 w-0.5 bg-warn" style={{ left: `${nowPos}%` }} />}
                </div>
                <p className="text-xs text-muted">
                  {blocks.length === 0 ? (
                    <span className="text-ok">Wolne cały dzień</span>
                  ) : (
                    blocks.map((b, i) => (
                      <span key={b.start.toISOString()}>
                        {i > 0 && " · "}
                        <span className={own(b) ? "text-accent" : undefined}>
                          <Nums>{label(b)}</Nums>
                          {own(b) && " (Twoja)"}
                        </span>
                      </span>
                    ))
                  )}
                </p>
              </div>

              {driver && (
                <Link
                  href={`/rezerwuj?auto=${v.id}${day === today ? "" : `&data=${day}`}`}
                  className="hidden rounded-lg px-2.5 py-1.5 text-xs font-medium text-accent hover:bg-accent-soft sm:block"
                >
                  Rezerwuj
                </Link>
              )}
            </div>
          );
        })}
      </div>

    </div>
  );
}
