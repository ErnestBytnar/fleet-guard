import { z } from "zod";
import { RULE_TITLES } from "@/lib/rules/registry";
import type { createClient } from "@/lib/supabase/server";
import { parseTstzRange } from "@/lib/time";
import type { TimelineAudit, TimelineInput } from "./build";

// Dane osi czasu auta (D-053) sesją użytkownika: RLS decyduje, co widzi rola (admin i księgowość: dane floty; dziennik
// zmian tylko admin, więc dla księgowości ta część jest pusta, a nie poszerzona). Z dziennika bierzemy tylko tabelę,
// operację, autora i czas, bez treści wiersza (dane osobowe zostają w dzienniku).

type Supabase = Awaited<ReturnType<typeof createClient>>;

const LIMIT = 1000; // max_rows PostgREST; osiągnięty limit = ostrzeżenie na ekranie, a nie cicho obcięta oś
const MARGIN_MS = 3 * 86_400_000; // rezerwacje i wydania tuż poza okresem: pokrycie zdarzeń na brzegach okresu

const num = z.union([z.number(), z.string()]).transform(Number);
const date = z.string().transform((s) => new Date(s));
const nullableDate = z.string().nullable().transform((s) => (s ? new Date(s) : null));
const Person = z.object({ display_name: z.string().nullable(), email: z.string() }).nullable();
const personName = (p: z.infer<typeof Person>) => (p ? (p.display_name ?? p.email) : null);

const Vehicle = z.object({ id: z.guid(), name: z.string(), plate: z.string(), kind: z.enum(["ice", "ev"]) });
const Reservation = z.object({
  id: z.guid(),
  period: z.string().transform((raw) => parseTstzRange(raw)),
  period_set_at: date,
  status: z.enum(["booked", "in_use", "returned", "cancelled"]),
  user_id: z.guid(),
  person: Person,
});
const Usage = z.object({
  id: z.guid(),
  reservation_id: z.guid(),
  checked_out_at: date,
  checked_in_at: nullableDate,
  checked_in_by: z.guid().nullable(),
  readings: z.array(z.object({ km: num, read_at: date, voided_at: z.string().nullable() })),
});
const Fuel = z.object({ id: z.guid(), occurred_at: date, liters: num, amount_pln: num, station: z.string(), card_last4: z.string() });
const Drive = z.object({ id: z.guid(), started_at: date, ended_at: date, distance_km: num });
const Charge = z.object({ id: z.guid(), started_at: date, ended_at: date, energy_kwh: num, cost_pln: num.nullable(), charger_type: z.enum(["company", "supercharger", "other"]) });
const Alert = z.object({ id: z.guid(), rule_code: z.string(), period: z.string().transform((raw) => parseTstzRange(raw)), status: z.enum(["open", "closed"]) });
const Audit = z.object({ id: z.union([z.number(), z.string()]).transform(String), occurred_at: date, table_name: z.string(), operation: z.string(), actor_id: z.guid().nullable() });
const Profile = z.object({ id: z.guid(), display_name: z.string().nullable(), email: z.string() });

export type TimelineVehicle = z.infer<typeof Vehicle>;
export type TimelineData = { vehicle: TimelineVehicle; input: TimelineInput; truncated: boolean };

function fail(what: string, error: { code?: string } | null): never {
  console.error(`timeline: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych osi czasu (${what}).`);
}

function parse<T>(what: string, schema: z.ZodType<T>, res: { data: unknown; error: { code?: string } | null }): T[] {
  if (res.error) fail(what, res.error);
  const parsed = z.array(schema).safeParse(res.data ?? []);
  if (!parsed.success) fail(what, null);
  return parsed.data;
}

export async function loadTimeline(supabase: Supabase, vehicleId: string, from: Date, to: Date, withAudit: boolean): Promise<TimelineData | null> {
  const vehicleRes = await supabase.from("vehicles").select("id, name, plate, kind").eq("id", vehicleId).maybeSingle();
  if (vehicleRes.error) fail("vehicle", vehicleRes.error);
  if (!vehicleRes.data) return null;
  const vehicle = Vehicle.parse(vehicleRes.data);

  const wide = `[${new Date(from.getTime() - MARGIN_MS).toISOString()},${new Date(to.getTime() + MARGIN_MS).toISOString()})`;
  const range = `[${from.toISOString()},${to.toISOString()})`;
  const [fromIso, toIso] = [from.toISOString(), to.toISOString()];

  const [reservationsRes, fuelRes, drivesRes, chargesRes, alertsRes, toleranceRes] = await Promise.all([
    supabase
      .from("reservations")
      .select("id, period, period_set_at, status, user_id, person:profiles!reservations_user_id_fkey(display_name, email)")
      .eq("vehicle_id", vehicleId)
      .overlaps("period", wide)
      .order("period")
      .limit(LIMIT),
    supabase.from("fuel_transactions").select("id, occurred_at, liters, amount_pln, station, card_last4").eq("vehicle_id", vehicleId).gte("occurred_at", fromIso).lt("occurred_at", toIso).order("occurred_at").limit(LIMIT),
    supabase.from("tesla_drives").select("id, started_at, ended_at, distance_km").eq("vehicle_id", vehicleId).gte("started_at", fromIso).lt("started_at", toIso).order("started_at").limit(LIMIT),
    supabase.from("tesla_charges").select("id, started_at, ended_at, energy_kwh, cost_pln, charger_type").eq("vehicle_id", vehicleId).gte("started_at", fromIso).lt("started_at", toIso).order("started_at").limit(LIMIT),
    supabase.from("alerts").select("id, rule_code, period, status").eq("vehicle_id", vehicleId).overlaps("period", range).order("period").limit(LIMIT),
    // Tolerancja luki licznika z aktywnej wersji R-04 (D-051), jak w regule.
    supabase.from("rule_versions").select("params").eq("rule_code", "R-04").order("version", { ascending: false }).limit(1),
  ]);
  const reservations = parse("reservations", Reservation, reservationsRes);
  const fuel = parse("fuel", Fuel, fuelRes);
  const drives = parse("drives", Drive, drivesRes);
  const charges = parse("charges", Charge, chargesRes);
  const alerts = parse("alerts", Alert, alertsRes);
  const tolerance = Number((toleranceRes.data?.[0]?.params as Record<string, unknown> | undefined)?.gap_tolerance_km ?? 5);

  const reservationIds = reservations.map((r) => r.id);
  const usages = reservationIds.length
    ? parse(
        "usages",
        Usage,
        await supabase
          .from("vehicle_usages")
          .select("id, reservation_id, checked_out_at, checked_in_at, checked_in_by, readings:odometer_readings(km, read_at, voided_at)")
          .in("reservation_id", reservationIds)
          .limit(LIMIT),
      )
    : [];

  let audit: TimelineAudit[] = [];
  let auditCount = 0;
  if (withAudit) {
    const related = [`row_id.eq.${vehicleId}`, `new_data->>vehicle_id.eq.${vehicleId}`, `old_data->>vehicle_id.eq.${vehicleId}`];
    if (reservationIds.length) related.push(`row_id.in.(${reservationIds.join(",")})`, `new_data->>reservation_id.in.(${reservationIds.join(",")})`);
    const rows = parse(
      "audit",
      Audit,
      await supabase.from("audit_log").select("id, occurred_at, table_name, operation, actor_id").gte("occurred_at", fromIso).lt("occurred_at", toIso).or(related.join(",")).order("occurred_at").limit(LIMIT),
    );
    auditCount = rows.length;
    const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((id): id is string => id !== null))];
    const actors = actorIds.length ? parse("actors", Profile, await supabase.from("profiles").select("id, display_name, email").in("id", actorIds)) : [];
    const actorName = new Map(actors.map((p) => [p.id, p.display_name ?? p.email]));
    audit = rows.map((r) => ({ id: r.id, occurredAt: r.occurred_at, table: r.table_name, operation: r.operation, actor: r.actor_id ? (actorName.get(r.actor_id) ?? "konto usunięte") : "system" }));
  }

  const userOf = new Map(reservations.map((r) => [r.id, r.user_id]));
  const valid = (u: z.infer<typeof Usage>) => u.readings.filter((r) => r.voided_at === null).sort((a, b) => a.read_at.getTime() - b.read_at.getTime());
  const input: TimelineInput = {
    vehicleId,
    from,
    to,
    reservations: reservations.map((r) => ({ id: r.id, start: r.period.start, end: r.period.end, periodSetAt: r.period_set_at, status: r.status, person: personName(r.person) })),
    usages: usages.map((u) => {
      const readings = valid(u);
      const out = readings.find((r) => r.read_at.getTime() <= u.checked_out_at.getTime()) ?? null;
      const back = u.checked_in_at ? (readings.findLast((r) => r.read_at.getTime() >= u.checked_in_at!.getTime()) ?? null) : null;
      return {
        id: u.id,
        reservationId: u.reservation_id,
        checkedOutAt: u.checked_out_at,
        checkedInAt: u.checked_in_at,
        outKm: out?.km ?? null,
        inKm: back?.km ?? null,
        returnedByOther: u.checked_in_by !== null && u.checked_in_by !== userOf.get(u.reservation_id),
      };
    }),
    fuel: fuel.map((t) => ({ id: t.id, occurredAt: t.occurred_at, liters: t.liters, amountPln: t.amount_pln, station: t.station, cardLast4: t.card_last4 })),
    drives: drives.map((d) => ({ id: d.id, startedAt: d.started_at, endedAt: d.ended_at, distanceKm: d.distance_km })),
    charges: charges.map((c) => ({ id: c.id, startedAt: c.started_at, endedAt: c.ended_at, energyKwh: c.energy_kwh, costPln: c.cost_pln, chargerType: c.charger_type })),
    alerts: alerts.map((a) => ({ id: a.id, ruleCode: a.rule_code, title: RULE_TITLES[a.rule_code] ?? a.rule_code, start: a.period.start, end: a.period.end, status: a.status })),
    audit,
    gapToleranceKm: Number.isFinite(tolerance) ? tolerance : 5,
  };
  const truncated = [reservations, fuel, drives, charges, alerts, usages].some((rows) => rows.length >= LIMIT) || auditCount >= LIMIT;
  return { vehicle, input, truncated };
}
