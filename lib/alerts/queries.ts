import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { parseTstzRange } from "@/lib/time";

// Alerty dla admina i księgowości (RLS: tylko te dwie role). Sesja użytkownika, wiersze sprawdzane schematem.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const date = z.string().transform((s) => new Date(s));
const decimal = z.union([z.number(), z.string()]).transform(Number);
const Person = z.object({ display_name: z.string().nullable(), email: z.string() });
const personName = (p: z.infer<typeof Person> | null) => (p ? (p.display_name ?? p.email) : null);

function fail(what: string, error: { code?: string } | null): never {
  console.error(`fleet: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

export type AlertStatus = "open" | "closed";

const AlertRow = z
  .object({
    id: z.guid(),
    rule_code: z.string(),
    rule_version: z.number().int(),
    rule_params: z.record(z.string(), z.number()),
    period: z.string().transform((raw) => parseTstzRange(raw)),
    explanation: z.string(),
    evidence: z.record(z.string(), z.unknown()),
    status: z.enum(["open", "closed"]),
    created_at: date,
    closed_at: z.string().nullable().transform((s) => (s ? new Date(s) : null)),
    close_comment: z.string().nullable(),
    vehicle: z.object({ id: z.guid(), name: z.string(), plate: z.string(), kind: z.enum(["ice", "ev"]) }),
    closer: Person.nullable(),
    people: z.array(z.object({ user_id: z.guid(), basis: z.string(), person: Person.nullable() })),
  })
  .transform((r) => ({
    id: r.id,
    ruleCode: r.rule_code,
    ruleVersion: r.rule_version,
    ruleParams: r.rule_params,
    start: r.period.start,
    end: r.period.end,
    explanation: r.explanation,
    evidence: r.evidence,
    status: r.status,
    createdAt: r.created_at,
    closedAt: r.closed_at,
    closeComment: r.close_comment,
    closedBy: personName(r.closer),
    vehicle: r.vehicle,
    people: r.people.map((p) => ({ userId: p.user_id, basis: p.basis, name: personName(p.person) })),
  }));
export type AlertRow = z.infer<typeof AlertRow>;

const ALERT_COLUMNS =
  "id, rule_code, rule_version, rule_params, period, explanation, evidence, status, created_at, closed_at, close_comment, " +
  "vehicle:vehicles!inner(id, name, plate, kind), closer:profiles!alerts_closed_by_fkey(display_name, email), " +
  "people:alert_people(user_id, basis, person:profiles!alert_people_user_id_fkey(display_name, email))";

const PAGE = 1000; // max_rows PostgREST: większe zapytanie zostałoby po cichu obcięte

// Lista alertów, stronicowana. Ekran pokazuje najnowsze `limit`; eksport (complete) przy przekroczeniu limitu
// kończy się błędem zamiast cichego obcięcia pliku.
export async function listAlerts(
  supabase: Supabase,
  { status, from, to, limit = 500, complete = false }: { status?: AlertStatus; from?: Date; to?: Date; limit?: number; complete?: boolean },
): Promise<AlertRow[]> {
  const out: AlertRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    let query = supabase.from("alerts").select(ALERT_COLUMNS);
    if (status) query = query.eq("status", status);
    if (from && to) query = query.overlaps("period", `[${from.toISOString()},${to.toISOString()})`);
    const size = Math.min(PAGE, limit + 1 - offset);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + size - 1);
    if (error) fail("alerts", error);
    const parsed = z.array(AlertRow).safeParse(data);
    if (!parsed.success) fail("alerts", null);
    out.push(...parsed.data);
    if (out.length > limit) {
      if (complete) fail("alerts: ponad limit eksportu", null);
      return out.slice(0, limit);
    }
    if (parsed.data.length < size) return out;
  }
}

export async function getAlert(supabase: Supabase, id: string): Promise<AlertRow | null> {
  const { data, error } = await supabase.from("alerts").select(ALERT_COLUMNS).eq("id", id).maybeSingle();
  if (error) fail("alert", error);
  if (!data) return null;
  const parsed = AlertRow.safeParse(data);
  if (!parsed.success) fail("alert", null);
  return parsed.data;
}

export async function countOpenAlerts(supabase: Supabase): Promise<number> {
  const { count, error } = await supabase.from("alerts").select("id", { count: "exact", head: true }).eq("status", "open");
  if (error) fail("alerts count", error);
  return count ?? 0;
}

// Dane źródłowe alertu: wiersze wskazane w evidence (transaction_ids, reading_ids, usage_ids, drive_ids, charge_ids).
const ids = (evidence: Record<string, unknown>, key: string) => {
  const parsed = z.array(z.guid()).max(200).safeParse(evidence[key]);
  return parsed.success ? parsed.data : [];
};

const Transaction = z.object({
  id: z.guid(),
  occurred_at: date,
  card_last4: z.string(),
  station: z.string(),
  liters: decimal,
  amount_pln: decimal,
  receipt_signature: z.string().nullable(),
  reservation_id: z.guid().nullable(),
});
const Reading = z.object({
  id: z.guid(),
  read_at: date,
  km: decimal,
  source: z.enum(["manual", "tesla_api"]),
  voided_at: z.string().nullable(),
  usage_id: z.guid().nullable(),
  recorder: Person.nullable(),
});
const Drive = z.object({
  id: z.guid(),
  external_id: z.string(),
  started_at: date,
  ended_at: date,
  distance_km: decimal,
  odometer_start_km: decimal.nullable(),
  odometer_end_km: decimal.nullable(),
});
const Charge = z.object({
  id: z.guid(),
  external_id: z.string(),
  started_at: date,
  energy_kwh: decimal,
  cost_pln: decimal.nullable(),
  charger_type: z.enum(["company", "supercharger", "other"]),
});

// Wydanie i zwrot (R-04, R-05, R-09): kto wpisał zwrot i powód zwrotu przez admina (RLS: admin i księgowość).
const Usage = z.object({
  id: z.guid(),
  checked_out_at: date,
  checked_in_at: date.nullable(),
  admin_check_in_reason: z.string().nullable(),
  returner: Person.nullable(),
  reservation: z.object({ period: z.string().transform((raw) => parseTstzRange(raw)) }),
});

export type UsageSource = {
  id: string;
  checkedOutAt: Date;
  checkedInAt: Date | null;
  reservationEnd: Date;
  returnedBy: string | null;
  adminReason: string | null;
};

export type AlertSources = {
  usages: UsageSource[];
  transactions: z.infer<typeof Transaction>[];
  readings: (Omit<z.infer<typeof Reading>, "recorder"> & { recordedBy: string | null })[];
  drives: z.infer<typeof Drive>[];
  charges: z.infer<typeof Charge>[];
};

async function rowsByIds<T extends z.ZodType>(supabase: Supabase, table: string, columns: string, order: string, list: string[], schema: T): Promise<z.infer<T>[]> {
  if (list.length === 0) return [];
  const { data, error } = await supabase.from(table).select(columns).in("id", list).order(order);
  if (error) fail(table, error);
  const parsed = z.array(schema).safeParse(data);
  if (!parsed.success) fail(table, null);
  return parsed.data;
}

export async function getAlertSources(supabase: Supabase, evidence: Record<string, unknown>): Promise<AlertSources> {
  const [usages, transactions, readings, drives, charges] = await Promise.all([
    rowsByIds(supabase, "vehicle_usages", "id, checked_out_at, checked_in_at, admin_check_in_reason, returner:profiles!vehicle_usages_checked_in_by_fkey(display_name, email), reservation:reservations(period)", "checked_out_at", ids(evidence, "usage_ids"), Usage),
    rowsByIds(supabase, "fuel_transactions", "id, occurred_at, card_last4, station, liters, amount_pln, receipt_signature, reservation_id", "occurred_at", ids(evidence, "transaction_ids"), Transaction),
    rowsByIds(supabase, "odometer_readings", "id, read_at, km, source, voided_at, usage_id, recorder:profiles!odometer_readings_recorded_by_fkey(display_name, email)", "read_at", ids(evidence, "reading_ids"), Reading),
    rowsByIds(supabase, "tesla_drives", "id, external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km", "started_at", ids(evidence, "drive_ids"), Drive),
    rowsByIds(supabase, "tesla_charges", "id, external_id, started_at, energy_kwh, cost_pln, charger_type", "started_at", ids(evidence, "charge_ids"), Charge),
  ]);
  return {
    usages: usages.map((u) => ({
      id: u.id,
      checkedOutAt: u.checked_out_at,
      checkedInAt: u.checked_in_at,
      reservationEnd: u.reservation.period.end,
      returnedBy: personName(u.returner),
      adminReason: u.admin_check_in_reason,
    })),
    transactions,
    readings: readings.map(({ recorder, ...r }) => ({ ...r, recordedBy: personName(recorder) })),
    drives,
    charges,
  };
}

// Historia alertu z dziennika zmian (RLS: tylko admin; księgowość dostaje pustą listę). actor_id nie ma klucza
// obcego (dziennik przeżywa usunięcie konta), więc nazwy osobnym zapytaniem.
const AuditRow = z.object({ occurred_at: date, actor_id: z.guid().nullable(), actor_role: z.string(), operation: z.string() });
export type AuditEntry = { at: Date; operation: string; actorRole: string; actor: string | null };

export async function getAlertHistory(supabase: Supabase, id: string): Promise<AuditEntry[]> {
  const { data, error } = await supabase
    .from("audit_log")
    .select("occurred_at, actor_id, actor_role, operation")
    .eq("table_name", "alerts")
    .eq("row_id", id)
    .order("occurred_at");
  if (error) fail("audit_log", error);
  const parsed = z.array(AuditRow).safeParse(data);
  if (!parsed.success) fail("audit_log", null);
  const actorIds = [...new Set(parsed.data.map((r) => r.actor_id).filter((v): v is string => v !== null))];
  const names = new Map<string, string>();
  if (actorIds.length > 0) {
    const { data: people, error: peopleError } = await supabase.from("profiles").select("id, display_name, email").in("id", actorIds);
    if (peopleError) fail("profiles", peopleError);
    for (const p of z.array(Person.extend({ id: z.guid() })).parse(people)) names.set(p.id, personName(p)!);
  }
  return parsed.data.map((r) => ({ at: r.occurred_at, operation: r.operation, actorRole: r.actor_role, actor: r.actor_id ? (names.get(r.actor_id) ?? null) : null }));
}
