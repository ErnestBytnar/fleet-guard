import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { parseTstzRange } from "@/lib/time";

// Rezerwacje wszystkich osób dla admina (/rezerwacje, D-048). Sesja użytkownika: RLS pokazuje adminowi wszystkie,
// innym rolom tylko własne, a strony i tak wpuszczają tylko admina.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const tstzRange = z.string().transform((raw) => parseTstzRange(raw));
const Row = z.object({
  id: z.guid(),
  user_id: z.guid(),
  period: tstzRange,
  purpose: z.string(),
  status: z.enum(["booked", "in_use", "returned", "cancelled"]),
  released_at: z.string().nullable(),
  correction_reason: z.string().nullable(),
  corrected_at: z.string().nullable(),
  vehicle: z.object({ id: z.guid(), name: z.string(), plate: z.string(), kind: z.enum(["ice", "ev"]) }),
  person: z.object({ display_name: z.string().nullable(), email: z.string() }).nullable(),
});

export type AdminReservation = {
  id: string;
  userId: string;
  start: Date;
  end: Date;
  purpose: string;
  status: "booked" | "in_use" | "returned" | "cancelled";
  releasedAt: Date | null;
  correction: { reason: string; at: Date } | null;
  vehicle: { id: string; name: string; plate: string; kind: "ice" | "ev" };
  person: string;
};

const COLUMNS =
  "id, user_id, period, purpose, status, released_at, correction_reason, corrected_at, " +
  "vehicle:vehicles!inner(id, name, plate, kind), person:profiles!reservations_user_id_fkey(display_name, email)";

function map(r: z.infer<typeof Row>): AdminReservation {
  return {
    id: r.id,
    userId: r.user_id,
    start: r.period.start,
    end: r.period.end,
    purpose: r.purpose,
    status: r.status,
    releasedAt: r.released_at ? new Date(r.released_at) : null,
    correction: r.correction_reason && r.corrected_at ? { reason: r.correction_reason, at: new Date(r.corrected_at) } : null,
    vehicle: r.vehicle,
    person: r.person ? (r.person.display_name?.trim() || r.person.email) : "konto usunięte",
  };
}

function fail(what: string, error: { code?: string } | null): never {
  console.error(`admin reservations: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

// Aktywne: wydane (także po czasie: auto nie wróciło) i przed odbiorem z końcem po teraz, bez zwolnionych.
// Filtr auta albo osoby opcjonalny.
export async function listActiveReservations(
  supabase: Supabase,
  filter: { vehicleId?: string; userId?: string } = {},
): Promise<AdminReservation[]> {
  const base = () => {
    let query = supabase.from("reservations").select(COLUMNS).is("released_at", null);
    if (filter.vehicleId) query = query.eq("vehicle_id", filter.vehicleId);
    if (filter.userId) query = query.eq("user_id", filter.userId);
    return query;
  };
  const [inUse, booked] = await Promise.all([
    base().eq("status", "in_use").order("period", { ascending: true }).limit(100),
    base()
      .eq("status", "booked")
      .overlaps("period", `[${new Date().toISOString()},infinity)`)
      .order("period", { ascending: true })
      .limit(300),
  ]);
  if (inUse.error) fail("reservations", inUse.error);
  if (booked.error) fail("reservations", booked.error);
  const parsed = z.array(Row).safeParse([...(inUse.data ?? []), ...(booked.data ?? [])]);
  if (!parsed.success) fail("reservations", null);
  return parsed.data.map(map).sort((a, b) => a.start.getTime() - b.start.getTime());
}

export async function getReservationForAdmin(supabase: Supabase, id: string): Promise<AdminReservation | null> {
  const { data, error } = await supabase.from("reservations").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) fail("reservation", error);
  if (!data) return null;
  const parsed = Row.safeParse(data);
  if (!parsed.success) fail("reservation", null);
  return map(parsed.data);
}

// Co admin może zrobić z rezerwacją (te same granice co w bazie: D-040, D-041, D-048).
export type AdminAction = "change" | "amend" | "return" | "none";
export const STARTED_MARGIN_MS = 30 * 60_000;

export function adminActionFor(r: Pick<AdminReservation, "status" | "releasedAt" | "start" | "end">, now: Date): AdminAction {
  if (r.status === "in_use") return "return";
  if (r.status !== "booked" || r.releasedAt || r.end <= now) return "none";
  return r.start.getTime() - STARTED_MARGIN_MS > now.getTime() ? "change" : "amend";
}
