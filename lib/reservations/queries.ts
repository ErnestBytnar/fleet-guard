import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { parseTstzRange, toTstzRange } from "@/lib/time";

// Odczyty dla Server Components, zawsze sesją użytkownika (RLS). Wiersze z bazy też sprawdzamy schematem:
// zmiana kształtu odpowiedzi kończy się błędem, a nie cichym `undefined` w interfejsie.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type VehicleKind = "ice" | "ev";
export type ReservationStatus = "booked" | "in_use" | "returned" | "cancelled";

const Vehicle = z.object({
  id: z.guid(),
  name: z.string(),
  plate: z.string(),
  kind: z.enum(["ice", "ev"]),
});
export type Vehicle = z.infer<typeof Vehicle>;

const tstzRange = z.string().transform((raw) => parseTstzRange(raw));

const Busy = z.object({ vehicle_id: z.guid(), period: tstzRange });
export type BusyPeriod = { vehicleId: string; start: Date; end: Date };

const Reading = z.object({
  km: z.union([z.number(), z.string()]).transform(Number),
  read_at: z.string().transform((s) => new Date(s)),
  voided_at: z.string().nullable(),
});

// Relacja jeden do jednego (unikalny klucz obcy) przychodzi z PostgREST jako obiekt; na wszelki wypadek
// przyjmujemy też tablicę z jednym elementem.
function oneOrNull<T extends z.ZodType>(schema: T) {
  return z.union([schema, z.array(schema).max(1)]).nullable().transform((v) => (Array.isArray(v) ? (v[0] ?? null) : v));
}

const Usage = z.object({
  checked_out_at: z.string().transform((s) => new Date(s)),
  checked_in_at: z.string().nullable().transform((s) => (s ? new Date(s) : null)),
  readings: z.array(Reading),
});

const MyReservation = z.object({
  id: z.guid(),
  period: tstzRange,
  purpose: z.string(),
  status: z.enum(["booked", "in_use", "returned", "cancelled"]),
  released_at: z.string().nullable().transform((s) => (s ? new Date(s) : null)),
  created_at: z.string().transform((s) => new Date(s)),
  // D-048: powód zmiany przez admina (przeniesienie, anulowanie, skrócenie); widzi go osoba z rezerwacji.
  correction_reason: z.string().nullable(),
  corrected_at: z.string().nullable().transform((s) => (s ? new Date(s) : null)),
  vehicle: Vehicle,
  usage: oneOrNull(Usage),
});
export type MyReservation = z.infer<typeof MyReservation>;

const MY_RESERVATION_COLUMNS =
  "id, period, purpose, status, released_at, created_at, correction_reason, corrected_at, vehicle:vehicles!inner(id, name, plate, kind), " +
  "usage:vehicle_usages(checked_out_at, checked_in_at, readings:odometer_readings(km, read_at, voided_at))";

function fail(what: string, error: { code?: string } | null): never {
  // Kod błędu do logów serwera; treść (może zawierać dane) zostaje w bazie.
  console.error(`fleet: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

// Stałe miejsce postoju (D-042): wszystkie trzy pola albo żadne (ograniczenie w bazie).
const coordinate = z.union([z.number(), z.string()]).transform(Number).pipe(z.number().finite());
const decimal = coordinate; // numeric z PostgREST: liczba albo tekst
const VehicleRow = Vehicle.extend({
  parking_lat: coordinate.nullable(),
  parking_lng: coordinate.nullable(),
  parking_label: z.string().nullable(),
  body_type: z.enum(["sedan", "kombi", "hatchback", "suv", "van"]).nullable(),
  photo_path: z.string().nullable(),
  fuel_norm_l_100km: decimal.nullable(),
  energy_kwh_100km: decimal.nullable(),
  fuel_price_pln: decimal.nullable(),
});
export type Parking = { lat: number; lng: number; label: string };
export type BookableVehicle = Vehicle & {
  parking: Parking | null;
  bodyType: "sedan" | "kombi" | "hatchback" | "suv" | "van" | null;
  photoPath: string | null; // D-044: obiekt w prywatnym buckecie; adres podpisuje strona
  consumption: number | null; // D-058: l/100 km albo kWh/100 km
  price: number | null; // D-058: bieżąca cena zł/l albo zł/kWh
};

export async function listVehicles(supabase: Supabase): Promise<BookableVehicle[]> {
  const { data, error } = await supabase
    .from("vehicles")
    .select("id, name, plate, kind, parking_lat, parking_lng, parking_label, body_type, photo_path, fuel_norm_l_100km, energy_kwh_100km, fuel_price_pln")
    .eq("is_active", true)
    .order("kind", { ascending: true })
    .order("name", { ascending: true });
  if (error) fail("vehicles", error);
  const parsed = z.array(VehicleRow).safeParse(data);
  if (!parsed.success) fail("vehicles", null);
  return parsed.data.map(({ parking_lat, parking_lng, parking_label, body_type, photo_path, fuel_norm_l_100km, energy_kwh_100km, fuel_price_pln, ...vehicle }) => ({
    ...vehicle,
    consumption: vehicle.kind === "ice" ? fuel_norm_l_100km : energy_kwh_100km,
    price: fuel_price_pln,
    bodyType: body_type,
    photoPath: photo_path,
    parking:
      parking_lat !== null && parking_lng !== null && parking_label !== null
        ? { lat: parking_lat, lng: parking_lng, label: parking_label }
        : null,
  }));
}

// Zajętość wszystkich aut: tylko auto i okres (vehicle_availability, wymaganie 8). Okno najwyżej 62 dni (baza).
export async function getBusyPeriods(supabase: Supabase, from: Date, to: Date): Promise<BusyPeriod[]> {
  const { data, error } = await supabase.rpc("vehicle_availability", { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) fail("availability", error);
  const parsed = z.array(Busy).safeParse(data);
  if (!parsed.success) fail("availability", null);
  return parsed.data.map((row) => ({ vehicleId: row.vehicle_id, start: row.period.start, end: row.period.end }));
}

// Własne rezerwacje. Filtr user_id jawnie: admin widzi przez RLS wszystkie, a „Moje” to tylko jego.
export async function listMyReservations(
  supabase: Supabase,
  userId: string,
  kind: "active" | "history",
): Promise<MyReservation[]> {
  let query = supabase.from("reservations").select(MY_RESERVATION_COLUMNS).eq("user_id", userId);
  query =
    kind === "active"
      ? // D-041: zwolniona (released_at) nie jest aktywna, trafia do historii.
        query.in("status", ["booked", "in_use"]).is("released_at", null).order("period", { ascending: true }).limit(20)
      : query
          .or("status.in.(returned,cancelled),released_at.not.is.null")
          .order("period", { ascending: false })
          .limit(20);
  const { data, error } = await query;
  if (error) fail("reservations", error);
  const parsed = z.array(MyReservation).safeParse(data);
  if (!parsed.success) fail("reservations", null);
  return parsed.data;
}

export async function getMyReservation(supabase: Supabase, userId: string, id: string): Promise<MyReservation | null> {
  const { data, error } = await supabase
    .from("reservations")
    .select(MY_RESERVATION_COLUMNS)
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) fail("reservation", error);
  if (!data) return null;
  const parsed = MyReservation.safeParse(data);
  if (!parsed.success) fail("reservation", null);
  return parsed.data;
}

// Własne rezerwacje nakładające się na okno: do oznaczenia „Twoja” w zajętości (bez danych innych osób).
export async function listMyPeriodsInWindow(supabase: Supabase, userId: string, from: Date, to: Date): Promise<BusyPeriod[]> {
  const { data, error } = await supabase
    .from("reservations")
    .select("vehicle_id, period")
    .eq("user_id", userId)
    .neq("status", "cancelled")
    .overlaps("period", toTstzRange(from, to));
  if (error) fail("my periods", error);
  const parsed = z.array(Busy).safeParse(data);
  if (!parsed.success) fail("my periods", null);
  return parsed.data.map((row) => ({ vehicleId: row.vehicle_id, start: row.period.start, end: row.period.end }));
}

// Wspólna lista celów (D-042): czyta każdy członek, dopisuje akcja rezerwacji („Inne”). D-047: najczęściej
// używane na początku (licznik użyć), bez ukrytych (admin widzi je przez RLS, więc filtr jawnie).
export async function listPurposes(supabase: Supabase): Promise<string[]> {
  const { data, error } = await supabase
    .from("reservation_purposes")
    .select("name")
    .is("hidden_at", null)
    .order("use_count", { ascending: false })
    .order("name")
    .limit(200);
  if (error) fail("purposes", error);
  const parsed = z.array(z.object({ name: z.string() })).safeParse(data);
  if (!parsed.success) fail("purposes", null);
  return parsed.data.map((row) => row.name);
}

// Auta wydane (status in_use), dla admina: zwrot za osobę, która nie wpisała go sama (admin_check_in). RLS: admin
// czyta wszystkie rezerwacje; dla innych ról zapytanie zwraca tylko własne, a strona i tak wpuszcza tylko admina.
const CheckedOut = z.object({
  id: z.guid(),
  user_id: z.guid(),
  period: tstzRange,
  vehicle: Vehicle,
  person: z.object({ display_name: z.string().nullable(), email: z.string() }).nullable(),
  usage: oneOrNull(z.object({ checked_out_at: z.string().transform((s) => new Date(s)) })),
});
export type CheckedOutReservation = {
  id: string;
  userId: string;
  start: Date;
  end: Date;
  vehicle: Vehicle;
  person: string | null;
  checkedOutAt: Date | null;
};

export async function listCheckedOut(supabase: Supabase): Promise<CheckedOutReservation[]> {
  const { data, error } = await supabase
    .from("reservations")
    .select(
      "id, user_id, period, vehicle:vehicles!inner(id, name, plate, kind), " +
        "person:profiles!reservations_user_id_fkey(display_name, email), usage:vehicle_usages(checked_out_at)",
    )
    .eq("status", "in_use")
    .order("period", { ascending: true })
    .limit(100);
  if (error) fail("checked out", error);
  const parsed = z.array(CheckedOut).safeParse(data);
  if (!parsed.success) fail("checked out", null);
  return parsed.data.map((r) => ({
    id: r.id,
    userId: r.user_id,
    start: r.period.start,
    end: r.period.end,
    vehicle: r.vehicle,
    person: r.person ? (r.person.display_name ?? r.person.email) : null,
    checkedOutAt: r.usage?.checked_out_at ?? null,
  }));
}

// Lista celów dla admina (/cele, D-047): także ukryte, z licznikiem użyć. RLS: ukryte widzi tylko admin.
const AdminPurpose = z.object({ id: z.guid(), name: z.string(), hidden_at: z.string().nullable(), use_count: z.number().int() });
export type AdminPurpose = { id: string; name: string; hidden: boolean; uses: number };

export async function listAllPurposes(supabase: Supabase): Promise<AdminPurpose[]> {
  const { data, error } = await supabase
    .from("reservation_purposes")
    .select("id, name, hidden_at, use_count")
    .order("use_count", { ascending: false })
    .order("name")
    .limit(1000);
  if (error) fail("purposes", error);
  const parsed = z.array(AdminPurpose).safeParse(data);
  if (!parsed.success) fail("purposes", null);
  return parsed.data
    .map((p) => ({ id: p.id, name: p.name, hidden: p.hidden_at !== null, uses: p.use_count }))
    .sort((a, b) => Number(a.hidden) - Number(b.hidden));
}

// Ostatnia własna rezerwacja (ulepszenie 5, „Jak ostatnio”): auto i cel. Anulowane też się liczą: to nadal wybór
// osoby. RLS: pracownik czyta tylko swoje.
export async function lastOwnReservation(supabase: Supabase, userId: string): Promise<{ vehicleId: string; purpose: string } | null> {
  const { data, error } = await supabase
    .from("reservations")
    .select("vehicle_id, purpose")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const parsed = z.object({ vehicle_id: z.guid(), purpose: z.string() }).nullable().safeParse(data);
  if (error || !parsed.success) {
    console.warn("reservations: last own failed", { code: error?.code ?? "parse" });
    return null; // skrót, nie blokujemy formularza
  }
  return parsed.data ? { vehicleId: parsed.data.vehicle_id, purpose: parsed.data.purpose } : null;
}
