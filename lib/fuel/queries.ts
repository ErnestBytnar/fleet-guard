import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { parseTstzRange } from "@/lib/time";

// Odczyty dla importu i raportów (admin i księgowość), sesją użytkownika: RLS decyduje, co widać.
// Wiersze sprawdzane schematem, jak w lib/reservations/queries.ts.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const date = z.string().transform((s) => new Date(s));
const decimal = z.union([z.number(), z.string()]).transform(Number);
const name = z
  .object({ display_name: z.string().nullable(), email: z.string() })
  .nullable()
  .transform((p) => (p ? (p.display_name ?? p.email) : null));

function fail(what: string, error: { code?: string } | null): never {
  console.error(`fleet: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

const ImportRow = z
  .object({
    id: z.guid(),
    file_name: z.string(),
    imported_at: date,
    rows_total: z.number().int(),
    rows_inserted: z.number().int(),
    rows_duplicate: z.number().int(),
    rows_rejected: z.number().int(),
    importer: name,
  })
  .transform((r) => ({
    id: r.id,
    fileName: r.file_name,
    importedAt: r.imported_at,
    total: r.rows_total,
    inserted: r.rows_inserted,
    duplicate: r.rows_duplicate,
    rejected: r.rows_rejected,
    importedBy: r.importer,
  }));
export type ImportRow = z.infer<typeof ImportRow>;

export async function listImports(supabase: Supabase, limit: number): Promise<ImportRow[]> {
  const { data, error } = await supabase
    .from("fuel_imports")
    .select("id, file_name, imported_at, rows_total, rows_inserted, rows_duplicate, rows_rejected, importer:profiles!fuel_imports_imported_by_fkey(display_name, email)")
    .order("imported_at", { ascending: false })
    .limit(limit);
  if (error) fail("fuel_imports", error);
  const parsed = z.array(ImportRow).safeParse(data);
  if (!parsed.success) fail("fuel_imports", null);
  return parsed.data;
}

const Vehicle = z.object({ name: z.string(), plate: z.string() });

const TransactionRow = z
  .object({
    id: z.guid(),
    occurred_at: date,
    card_last4: z.string(),
    station: z.string(),
    liters: decimal,
    amount_pln: decimal,
    receipt_signature: z.string().nullable(),
    vehicle: Vehicle,
    reservation: z
      .object({ id: z.guid(), person: name })
      .nullable(),
  })
  .transform((r) => ({
    id: r.id,
    occurredAt: r.occurred_at,
    cardLast4: r.card_last4,
    station: r.station,
    liters: r.liters,
    amountPln: r.amount_pln,
    signature: r.receipt_signature,
    vehicle: r.vehicle,
    reservationId: r.reservation?.id ?? null,
    person: r.reservation?.person ?? null,
  }));
export type TransactionRow = z.infer<typeof TransactionRow>;

const PAGE = 1000; // max_rows PostgREST

async function paged<T>(what: string, schema: z.ZodType<T>, query: (from: number, to: number) => PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  // Najwyżej 50 000 wierszy na miesiąc; więcej to błąd, a nie po cichu obcięty raport albo eksport.
  for (let offset = 0; ; offset += PAGE) {
    if (offset >= 50 * PAGE) fail(`${what}: ponad limit raportu`, null);
    const { data, error } = await query(offset, offset + PAGE - 1);
    if (error) fail(what, error);
    const parsed = z.array(schema).safeParse(data);
    if (!parsed.success) fail(what, null);
    out.push(...parsed.data);
    if (parsed.data.length < PAGE) return out;
  }
}

export function listTransactions(supabase: Supabase, from: Date, to: Date): Promise<TransactionRow[]> {
  return paged("fuel_transactions", TransactionRow, (a, b) =>
    supabase
      .from("fuel_transactions")
      .select(
        "id, occurred_at, card_last4, station, liters, amount_pln, receipt_signature, vehicle:vehicles!inner(name, plate), " +
          "reservation:reservations(id, person:profiles!reservations_user_id_fkey(display_name, email))",
      )
      .gte("occurred_at", from.toISOString())
      .lt("occurred_at", to.toISOString())
      .order("occurred_at")
      .order("id")
      .range(a, b),
  );
}

const ReservationRow = z
  .object({
    id: z.guid(),
    period: z.string().transform((raw) => parseTstzRange(raw)),
    purpose: z.string(),
    status: z.enum(["booked", "in_use", "returned", "cancelled"]),
    vehicle: Vehicle,
    person: name,
  })
  .transform((r) => ({ id: r.id, start: r.period.start, end: r.period.end, purpose: r.purpose, status: r.status, vehicle: r.vehicle, person: r.person }));
export type ReservationRow = z.infer<typeof ReservationRow>;

// Rezerwacje nachodzące na miesiąc.
export function listReservations(supabase: Supabase, from: Date, to: Date): Promise<ReservationRow[]> {
  return paged("reservations", ReservationRow, (a, b) =>
    supabase
      .from("reservations")
      .select("id, period, purpose, status, vehicle:vehicles!inner(name, plate), person:profiles!reservations_user_id_fkey(display_name, email)")
      .overlaps("period", `[${from.toISOString()},${to.toISOString()})`)
      .order("period")
      .order("id")
      .range(a, b),
  );
}
