import { attachUsage, coveringReservations, coversInterval, type CoverageReservation } from "@/lib/rules/coverage";
import { addDays, addMonths, type LocalDate, warsawDate } from "@/lib/time";

// Oś czasu auta (D-053): zdarzenia z wielu źródeł na jednej osi, z oznaczeniem zdarzeń poza rezerwacją (ta sama
// zasada pokrycia co reguły R-02, R-06, R-07: coverage.ts) i luk licznika między zwrotem a kolejnym wydaniem (jak R-04).
// Czysta funkcja: dane ładuje lib/timeline/queries.ts sesją użytkownika (RLS), tu bez bazy i bez zegara.

export type TimelineSource = "reservation" | "usage" | "fuel" | "tesla" | "alert" | "audit";
export const TIMELINE_SOURCES: readonly TimelineSource[] = ["reservation", "usage", "fuel", "tesla", "alert", "audit"];

export type TimelineEvent = {
  key: string;
  source: TimelineSource;
  at: Date;
  end: Date | null;
  title: string;
  detail: string | null;
  person: string | null;
  outside: boolean; // zdarzenie auta bez pokrycia rezerwacją
  gap: boolean; // luka licznika
  href: string | null;
};

export type TimelineReservation = { id: string; start: Date; end: Date; periodSetAt: Date; status: CoverageReservation["status"]; person: string | null };
export type TimelineUsage = { id: string; reservationId: string; checkedOutAt: Date; checkedInAt: Date | null; outKm: number | null; inKm: number | null; returnedByOther: boolean };
export type TimelineFuel = { id: string; occurredAt: Date; liters: number; amountPln: number; station: string; cardLast4: string };
export type TimelineDrive = { id: string; startedAt: Date; endedAt: Date; distanceKm: number };
export type TimelineCharge = { id: string; startedAt: Date; endedAt: Date; energyKwh: number; costPln: number | null; chargerType: "company" | "supercharger" | "other" };
export type TimelineAlert = { id: string; ruleCode: string; title: string; start: Date; end: Date; status: "open" | "closed" };
export type TimelineAudit = { id: string; occurredAt: Date; table: string; operation: string; actor: string | null };

export type TimelineInput = {
  vehicleId: string;
  from: Date;
  to: Date;
  reservations: TimelineReservation[];
  usages: TimelineUsage[];
  fuel: TimelineFuel[];
  drives: TimelineDrive[];
  charges: TimelineCharge[];
  alerts: TimelineAlert[];
  audit: TimelineAudit[];
  gapToleranceKm: number;
};

const STATUS: Record<CoverageReservation["status"], string> = { booked: "zarezerwowana", in_use: "w użyciu", returned: "zwrócona", cancelled: "anulowana" };
const CHARGER: Record<TimelineCharge["chargerType"], string> = { company: "ładowarka firmowa", supercharger: "Supercharger", other: "inna ładowarka" };
const TABLES: Record<string, string> = {
  reservations: "rezerwacja",
  vehicle_usages: "wydanie lub zwrot",
  odometer_readings: "odczyt licznika",
  fuel_transactions: "transakcja kartą",
  fuel_cards: "karta paliwowa",
  vehicles: "dane auta",
  vehicle_prices: "cena paliwa",
  alerts: "alert",
};
const OPERATIONS: Record<string, string> = { INSERT: "dodanie", UPDATE: "zmiana", DELETE: "usunięcie" };

const n = (v: number, digits = 1) => v.toLocaleString("pl-PL", { maximumFractionDigits: digits });
const kmText = (v: number) => `${n(v, 0)} km`;

export function buildTimeline(input: TimelineInput): TimelineEvent[] {
  const { vehicleId, from, to } = input;
  const inRange = (t: Date) => t.getTime() >= from.getTime() && t.getTime() < to.getTime();
  const coverage = attachUsage(
    input.reservations.map((r) => ({ id: r.id, vehicleId, start: r.start, end: r.end, periodSetAt: r.periodSetAt, status: r.status })),
    input.usages.map((u) => ({ reservationId: u.reservationId, checkedOutAt: u.checkedOutAt, checkedInAt: u.checkedInAt })),
  );
  const covered = (t: Date) => coveringReservations(coverage, vehicleId, t).length > 0;
  const coveredInterval = (s: Date, e: Date) => coverage.some((r) => coversInterval(r, vehicleId, s, e));
  const personOf = new Map(input.reservations.map((r) => [r.id, r.person]));
  const events: TimelineEvent[] = [];

  for (const r of input.reservations) {
    if (r.end.getTime() <= from.getTime() || r.start.getTime() >= to.getTime()) continue;
    events.push({
      key: `r:${r.id}`,
      source: "reservation",
      at: r.start,
      end: r.end,
      title: `Rezerwacja (${STATUS[r.status]})`,
      detail: null,
      person: r.person,
      outside: false,
      gap: false,
      href: null,
    });
  }

  const usages = [...input.usages].sort((a, b) => a.checkedOutAt.getTime() - b.checkedOutAt.getTime());
  usages.forEach((u, i) => {
    const person = personOf.get(u.reservationId) ?? null;
    if (inRange(u.checkedOutAt)) {
      events.push({ key: `o:${u.id}`, source: "usage", at: u.checkedOutAt, end: null, title: "Wydanie auta", detail: u.outKm === null ? "bez odczytu licznika" : `licznik ${kmText(u.outKm)}`, person, outside: false, gap: false, href: null });
    }
    if (u.checkedInAt && inRange(u.checkedInAt)) {
      events.push({
        key: `i:${u.id}`,
        source: "usage",
        at: u.checkedInAt,
        end: null,
        title: u.returnedByOther ? "Zwrot auta (wpisany przez inną osobę)" : "Zwrot auta",
        detail: u.inKm === null ? "bez odczytu licznika" : `licznik ${kmText(u.inKm)}`,
        person,
        outside: false,
        gap: false,
        href: null,
      });
    }
    const prev = usages[i - 1];
    if (prev && prev.inKm !== null && u.outKm !== null && u.outKm - prev.inKm > input.gapToleranceKm && inRange(u.checkedOutAt)) {
      events.push({
        key: `g:${u.id}`,
        source: "usage",
        at: u.checkedOutAt,
        end: null,
        title: "Luka licznika",
        detail: `+${kmText(u.outKm - prev.inKm)} między zwrotem (${kmText(prev.inKm)}) a wydaniem (${kmText(u.outKm)}), bez zapisu w rejestrze`,
        person: null,
        outside: false,
        gap: true,
        href: null,
      });
    }
  });

  for (const t of input.fuel) {
    if (!inRange(t.occurredAt)) continue;
    events.push({
      key: `f:${t.id}`,
      source: "fuel",
      at: t.occurredAt,
      end: null,
      title: "Tankowanie kartą",
      detail: `${n(t.liters, 2)} l, ${t.amountPln.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł · ${t.station} · karta …${t.cardLast4}`,
      person: null,
      outside: !covered(t.occurredAt),
      gap: false,
      href: null,
    });
  }
  for (const d of input.drives) {
    if (!inRange(d.startedAt)) continue;
    events.push({ key: `d:${d.id}`, source: "tesla", at: d.startedAt, end: d.endedAt, title: "Przejazd Tesli", detail: kmText(d.distanceKm), person: null, outside: !coveredInterval(d.startedAt, d.endedAt), gap: false, href: null });
  }
  for (const c of input.charges) {
    if (!inRange(c.startedAt)) continue;
    events.push({
      key: `c:${c.id}`,
      source: "tesla",
      at: c.startedAt,
      end: c.endedAt,
      title: "Ładowanie Tesli",
      detail: `${n(c.energyKwh)} kWh · ${CHARGER[c.chargerType]}${c.costPln === null ? "" : ` · ${c.costPln.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł`}`,
      person: null,
      // Ładowanie firmowe nie wymaga rezerwacji (R-07 dotyczy ładowań poza firmą).
      outside: c.chargerType !== "company" && !covered(c.startedAt),
      gap: false,
      href: null,
    });
  }
  for (const a of input.alerts) {
    events.push({ key: `a:${a.id}`, source: "alert", at: a.start, end: a.end, title: `Alert ${a.ruleCode}: ${a.title}`, detail: a.status === "open" ? "otwarty" : "zamknięty", person: null, outside: false, gap: false, href: `/alerty/${a.id}` });
  }
  for (const e of input.audit) {
    if (!inRange(e.occurredAt)) continue;
    events.push({
      key: `l:${e.id}`,
      source: "audit",
      at: e.occurredAt,
      end: null,
      title: `Dziennik: ${OPERATIONS[e.operation] ?? e.operation} (${TABLES[e.table] ?? e.table})`,
      detail: null,
      person: e.actor,
      outside: false,
      gap: false,
      href: null,
    });
  }

  return events.sort((a, b) => a.at.getTime() - b.at.getTime() || TIMELINE_SOURCES.indexOf(a.source) - TIMELINE_SOURCES.indexOf(b.source) || a.key.localeCompare(b.key));
}

// Okres osi czasu: daty lokalne od–do włącznie, najwyżej 3 miesiące (92 dni), domyślnie bieżący miesiąc.
export const TIMELINE_MAX_DAYS = 92;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (d: string) => {
  if (!DATE.test(d)) return false;
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(y, m - 1, day));
  return utc.getUTCFullYear() === y && utc.getUTCMonth() === m - 1 && utc.getUTCDate() === day;
};

export function parseTimelinePeriod(from: string | undefined, to: string | undefined, today: LocalDate): { from: LocalDate; to: LocalDate } | null {
  const month = today.slice(0, 7);
  const f = from ?? `${month}-01`;
  const t = to ?? addDays(`${addMonths(month, 1)}-01`, -1);
  if (!validDate(f) || !validDate(t) || t < f) return null;
  let days = 1;
  for (let d = f; d < t && days <= TIMELINE_MAX_DAYS; d = addDays(d, 1)) days += 1;
  return days <= TIMELINE_MAX_DAYS ? { from: f, to: t } : null;
}

// Link z alertu do osi czasu: okres alertu ±1 dzień (daty lokalne), przycięty do 92 dni od końca.
export function timelineHref(vehicleId: string, start: Date, end: Date): string {
  const to = addDays(warsawDate(end), 1);
  let from = addDays(warsawDate(start), -1);
  if (from < addDays(to, -(TIMELINE_MAX_DAYS - 1))) from = addDays(to, -(TIMELINE_MAX_DAYS - 1));
  return `/auta/${vehicleId}/os-czasu?od=${from}&do=${to}`;
}
