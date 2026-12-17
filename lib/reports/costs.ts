import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { addDays, dayBounds, warsawDate } from "@/lib/time";

// Raport kosztów przejazdów (D-044): osoba × auto w okresie od–do (daty lokalne, Europe/Warsaw). Szacunek:
// km × spalanie/100 × cena; spalanie i cena to bieżące dane auta (bez historii cen). Km: auto spalinowe z licznika
// przy wydaniu i zwrocie (różnica odczytów użycia), Tesla z przejazdów przypisanych do rezerwacji (Tessie).
// Użycie należy do okresu po chwili wydania. Sesja użytkownika: dane czytają tylko admin i księgowość (RLS).
// To rozliczenie kosztów, nie ocena jazdy: koszt wynika z normy auta, a nie ze spalania osoby (D-044).

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type CostUsage = {
  userId: string;
  person: string;
  vehicle: { id: string; name: string; plate: string; kind: "ice" | "ev"; consumption: number | null; price: number | null };
  km: number | null; // null: auto jeszcze nie wróciło (brak odczytu przy zwrocie)
};

export type CostRow = {
  person: string;
  vehicleName: string;
  plate: string;
  kind: "ice" | "ev";
  uses: number;
  openUses: number;
  km: number;
  consumption: number | null;
  price: number | null;
  cost: number | null; // null: auto bez spalania albo ceny
};

export type CostReport = { rows: CostRow[]; totalUses: number; totalKm: number; totalCost: number; missingData: boolean };

// Zaokrąglenie do grosza „połowa w górę” bez błędu binarnego (75,335 → 75,34, a nie 75,33).
export function roundMoney(value: number): number {
  return Math.round(Number((value * 100).toPrecision(12))) / 100;
}

export function costOf(km: number, consumption: number | null, price: number | null): number | null {
  return consumption == null || price == null ? null : roundMoney((km * consumption * price) / 100);
}

// Czysta funkcja: zsumowanie użyć z różnych dni na osobę i auto, suma okresu.
export function aggregateCosts(usages: CostUsage[]): CostReport {
  const groups = new Map<string, CostRow>();
  for (const u of usages) {
    const key = `${u.userId}|${u.vehicle.id}`;
    const row = groups.get(key) ?? {
      person: u.person,
      vehicleName: u.vehicle.name,
      plate: u.vehicle.plate,
      kind: u.vehicle.kind,
      uses: 0,
      openUses: 0,
      km: 0,
      consumption: u.vehicle.consumption,
      price: u.vehicle.price,
      cost: null,
    };
    row.uses += 1;
    if (u.km == null) row.openUses += 1;
    else row.km += u.km;
    groups.set(key, row);
  }
  const rows = [...groups.values()]
    .map((row) => ({ ...row, km: Math.round(row.km * 10) / 10, cost: costOf(row.km, row.consumption, row.price) }))
    .sort((a, b) => a.person.localeCompare(b.person, "pl") || a.vehicleName.localeCompare(b.vehicleName, "pl"));
  return {
    rows,
    totalUses: rows.reduce((s, r) => s + r.uses, 0),
    totalKm: Math.round(rows.reduce((s, r) => s + r.km, 0) * 10) / 10,
    totalCost: roundMoney(rows.reduce((s, r) => s + (r.cost ?? 0), 0)), // suma zaokrąglonych wierszy: zgadza się z tabelą
    missingData: rows.some((r) => r.cost == null && r.km > 0),
  };
}

// Okres z parametrów URL: domyślnie od początku bieżącego miesiąca do dziś; najwyżej 366 dni.
const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export type CostPeriod = { from: string; to: string; start: Date; end: Date };

export function costPeriod(fromRaw: unknown, toRaw: unknown, now: Date): CostPeriod | { error: string } {
  const today = warsawDate(now);
  const from = fromRaw === undefined || fromRaw === "" ? `${today.slice(0, 8)}01` : fromRaw;
  const to = toRaw === undefined || toRaw === "" ? today : toRaw;
  const f = LocalDate.safeParse(from);
  const t = LocalDate.safeParse(to);
  if (!f.success || !t.success) return { error: "Podaj daty okresu (od, do)." };
  try {
    const [start] = dayBounds(f.data);
    const [, end] = dayBounds(t.data);
    if (start >= end) return { error: "Data „od” musi być nie późniejsza niż „do”." };
    if (addDays(f.data, 366) < t.data) return { error: "Okres raportu: najwyżej 366 dni." };
    return { from: f.data, to: t.data, start, end };
  } catch {
    return { error: "Podaj poprawne daty okresu." };
  }
}

const num = z.union([z.number(), z.string()]).transform(Number);
const person = z
  .object({ display_name: z.string().nullable(), email: z.string() })
  .nullable()
  .transform((p) => (p ? (p.display_name?.trim() || p.email) : "konto usunięte"));
const UsageRow = z.object({
  id: z.guid(),
  reservation: z.object({
    id: z.guid(),
    user_id: z.guid(),
    person,
    vehicle: z.object({
      id: z.guid(),
      name: z.string(),
      plate: z.string(),
      kind: z.enum(["ice", "ev"]),
      fuel_norm_l_100km: num.nullable(),
      energy_kwh_100km: num.nullable(),
      fuel_price_pln: num.nullable(),
    }),
  }),
  readings: z.array(z.object({ km: num, voided_at: z.string().nullable() })),
  checked_in_at: z.string().nullable(),
});
const DriveRow = z.object({ reservation_id: z.guid(), distance_km: num });

const PAGE = 1000;
const MAX_ROWS = 50_000;

function fail(what: string, error: { code?: string } | null): never {
  console.error(`costs: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

export async function loadCostUsages(supabase: Supabase, start: Date, end: Date): Promise<CostUsage[]> {
  const rows: z.infer<typeof UsageRow>[] = [];
  for (let offset = 0; ; offset += PAGE) {
    if (offset >= MAX_ROWS) fail("usages: ponad limit raportu", null);
    const { data, error } = await supabase
      .from("vehicle_usages")
      .select(
        "id, checked_in_at, readings:odometer_readings(km, voided_at), " +
          "reservation:reservations!inner(id, user_id, person:profiles!reservations_user_id_fkey(display_name, email), " +
          "vehicle:vehicles!inner(id, name, plate, kind, fuel_norm_l_100km, energy_kwh_100km, fuel_price_pln))",
      )
      .gte("checked_out_at", start.toISOString())
      .lt("checked_out_at", end.toISOString())
      .order("checked_out_at")
      .order("id")
      .range(offset, offset + PAGE - 1);
    if (error) fail("usages", error);
    const parsed = z.array(UsageRow).safeParse(data);
    if (!parsed.success) fail("usages", null);
    rows.push(...parsed.data);
    if (parsed.data.length < PAGE) break;
  }

  // Tesla: km z przejazdów przypisanych do rezerwacji (tesla_drives.reservation_id, synchronizacja Tessie).
  const evReservations = rows.filter((r) => r.reservation.vehicle.kind === "ev").map((r) => r.reservation.id);
  const driveKm = new Map<string, number>();
  for (let i = 0; i < evReservations.length; i += 200) {
    const { data, error } = await supabase
      .from("tesla_drives")
      .select("reservation_id, distance_km")
      .in("reservation_id", evReservations.slice(i, i + 200))
      .limit(MAX_ROWS);
    if (error) fail("drives", error);
    const parsed = z.array(DriveRow).safeParse(data);
    if (!parsed.success) fail("drives", null);
    for (const d of parsed.data) driveKm.set(d.reservation_id, (driveKm.get(d.reservation_id) ?? 0) + d.distance_km);
  }

  return rows.map((r) => {
    const v = r.reservation.vehicle;
    let km: number | null;
    if (v.kind === "ev") {
      km = r.checked_in_at || driveKm.has(r.reservation.id) ? (driveKm.get(r.reservation.id) ?? 0) : null;
    } else {
      // Odczyty przy wydaniu i zwrocie tego użycia (unieważnione pomijamy): różnica skrajnych.
      const kms = r.readings.filter((x) => !x.voided_at).map((x) => x.km);
      km = r.checked_in_at && kms.length >= 2 ? Math.max(...kms) - Math.min(...kms) : null;
    }
    return {
      userId: r.reservation.user_id,
      person: r.reservation.person,
      vehicle: {
        id: v.id,
        name: v.name,
        plate: v.plate,
        kind: v.kind,
        consumption: v.kind === "ice" ? v.fuel_norm_l_100km : v.energy_kwh_100km,
        price: v.fuel_price_pln,
      },
      km,
    };
  });
}

export async function costReport(supabase: Supabase, start: Date, end: Date): Promise<CostReport> {
  return aggregateCosts(await loadCostUsages(supabase, start, end));
}
