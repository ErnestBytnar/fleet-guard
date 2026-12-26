import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { addDays, addMonths, dayBounds, warsawDate, warsawMonth } from "@/lib/time";

// Raporty kosztów przejazdów (D-044, D-045) za okres od–do (daty lokalne, Europe/Warsaw). Szacunek na użycie:
// km × spalanie/100 × cena, zaokrąglony do grosza; widoki sumują koszty użyć, więc suma jest ta sama w każdym.
// Spalanie z danych auta, cena obowiązująca w dniu wydania (historia cen, D-049). Km: auto spalinowe z licznika przy wydaniu i zwrocie,
// Tesla z przejazdów przypisanych do rezerwacji (Tessie). Użycie należy do okresu po chwili wydania; tankowania
// kartą po chwili transakcji. Sesja użytkownika: dane czytają tylko admin i księgowość (RLS).
// To rozliczenie kosztów, nie ocena jazdy: koszt wynika z normy auta, a nie ze spalania osoby (D-044).

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type CostVehicle = {
  id: string;
  name: string;
  plate: string;
  kind: "ice" | "ev";
  consumption: number | null; // l/100 km albo kWh/100 km
  price: number | null; // zł/l albo zł/kWh
};

export type CostUsage = {
  usageId: string;
  checkedOutAt: Date;
  userId: string;
  person: string; // etykieta osoby; przy powtórzonym imieniu z numerem (ulepszenie 11)
  vehicle: CostVehicle;
  odoFrom: number | null;
  odoTo: number | null;
  returned: boolean;
  km: number | null; // null: auto jeszcze nie wróciło albo brak danych o km (Tesla bez Tessie i bez licznika)
  price: number | null; // cena z dnia wydania (D-049)
  cost: number | null; // null: brak km, spalania albo ceny
};

export type CostData = { usages: CostUsage[]; vehicles: CostVehicle[]; cardPlnByVehicle: Map<string, number> };

// Zaokrąglenie do grosza „połowa w górę” bez błędu binarnego (75,335 → 75,34, a nie 75,33).
export function roundMoney(value: number): number {
  return Math.round(Number((value * 100).toPrecision(12))) / 100;
}
const roundKm = (value: number) => Math.round(Number((value * 10).toPrecision(12))) / 10;

export function costOf(km: number | null, consumption: number | null, price: number | null): number | null {
  return km == null || consumption == null || price == null ? null : roundMoney((km * consumption * price) / 100);
}

// ---------------------------------------------------------------------------------------------------------------------
// Widoki: jeden opis kolumn dla tabeli i CSV
// ---------------------------------------------------------------------------------------------------------------------

export const COST_VIEWS = ["osoba-auto", "osoba", "auto", "uzycia"] as const;
export type CostViewKind = (typeof COST_VIEWS)[number];
export const COST_VIEW_LABELS: Record<CostViewKind, string> = {
  "osoba-auto": "Osoba i auto",
  osoba: "Wg osoby",
  auto: "Wg auta",
  uzycia: "Szczegóły użyć",
};

export type CostCell =
  | { kind: "text"; value: string | null }
  | { kind: "num"; value: number | null; decimals: number; unit?: string }
  | { kind: "date"; value: Date };
export type CostView = { kind: CostViewKind; header: string[]; numeric: boolean[]; rows: CostCell[][]; total: CostCell[]; notes: string[] };

const text = (value: string | null): CostCell => ({ kind: "text", value });
const n = (value: number | null, decimals: number, unit?: string): CostCell => ({ kind: "num", value, decimals, unit });
const sum = (values: (number | null)[]) => values.reduce<number>((s, v) => s + (v ?? 0), 0);
const unitOf = (v: CostVehicle) => (v.kind === "ice" ? "l" : "kWh");
const byPl = (a: string, b: string) => a.localeCompare(b, "pl");

function groupBy<K>(usages: CostUsage[], key: (u: CostUsage) => K): Map<K, CostUsage[]> {
  const groups = new Map<K, CostUsage[]>();
  for (const u of usages) groups.set(key(u), [...(groups.get(key(u)) ?? []), u]);
  return groups;
}

// Jedna cena w grupie użyć: ta cena; brak ceny: null; różne ceny: undefined.
function uniformPrice(group: CostUsage[]): number | null | undefined {
  const prices = new Set(group.map((u) => u.price));
  return prices.size === 1 ? [...prices][0]! : undefined;
}

function notesFor(usages: CostUsage[]): string[] {
  const notes: string[] = [];
  if (usages.some((u) => !u.returned && u.km == null)) notes.push("Użycia bez zwrotu auta liczą się bez km i kosztu.");
  if (usages.some((u) => u.returned && u.km == null)) {
    notes.push("Część zwróconych użyć jest bez danych o km (Tesla bez przejazdów z Tessie i bez stanu licznika): nie wchodzą do sumy kosztu.");
  }
  if (usages.some((u) => u.km != null && u.cost == null)) notes.push("Część aut nie ma spalania albo ceny: ich koszt nie wchodzi do sumy (uzupełnij na /auta).");
  if ([...groupBy(usages, (u) => u.vehicle.id).values()].some((g) => uniformPrice(g) === undefined)) {
    notes.push("Cena zmieniała się w okresie: każde użycie liczone po cenie z dnia wydania auta.");
  }
  return notes;
}

export function costView(kind: CostViewKind, data: CostData): CostView {
  const { usages } = data;
  const totalKm = roundKm(sum(usages.map((u) => u.km)));
  const totalCost = roundMoney(sum(usages.map((u) => u.cost)));
  const notes = notesFor(usages);

  if (kind === "osoba") {
    const rows = [...groupBy(usages, (u) => u.userId).values()]
      .map((g) => ({ person: g[0]!.person, uses: g.length, km: roundKm(sum(g.map((u) => u.km))), cost: roundMoney(sum(g.map((u) => u.cost))) }))
      .sort((a, b) => byPl(a.person, b.person));
    return {
      kind,
      header: ["Osoba", "Liczba użyć", "Km", "Szacowany koszt zł"],
      numeric: [false, true, true, true],
      rows: rows.map((r) => [text(r.person), n(r.uses, 0), n(r.km, 1), n(r.cost, 2)]),
      total: [text("SUMA"), n(usages.length, 0), n(totalKm, 1), n(totalCost, 2)],
      notes,
    };
  }

  if (kind === "auto") {
    // Wszystkie auta z użyciem albo tankowaniem w okresie: tankowanie bez użycia też jest kosztem.
    const groups = groupBy(usages, (u) => u.vehicle.id);
    const rows = data.vehicles
      .filter((v) => groups.has(v.id) || data.cardPlnByVehicle.has(v.id))
      .map((v) => {
        const g = groups.get(v.id) ?? [];
        const cost = roundMoney(sum(g.map((u) => u.cost)));
        const card = roundMoney(data.cardPlnByVehicle.get(v.id) ?? 0);
        return { v, uses: g.length, km: roundKm(sum(g.map((u) => u.km))), cost, card, diff: roundMoney(card - cost) };
      })
      .sort((a, b) => byPl(a.v.name, b.v.name));
    const totalCard = roundMoney(sum(rows.map((r) => r.card)));
    return {
      kind,
      header: ["Auto", "Nr rejestracyjny", "Liczba użyć", "Km", "Szacowany koszt zł", "Tankowania kartą zł", "Różnica zł (karta − szacunek)"],
      numeric: [false, false, true, true, true, true, true],
      rows: rows.map((r) => [text(r.v.name), text(r.v.plate), n(r.uses, 0), n(r.km, 1), n(r.cost, 2), n(r.card, 2), n(r.diff, 2)]),
      total: [text("SUMA"), text(null), n(usages.length, 0), n(totalKm, 1), n(totalCost, 2), n(totalCard, 2), n(roundMoney(totalCard - totalCost), 2)],
      notes: [...notes, "Tankowania kartą według chwili transakcji w okresie; Tesla ładuje się bez karty paliwowej."],
    };
  }

  if (kind === "uzycia") {
    const rows = [...usages].sort((a, b) => a.checkedOutAt.getTime() - b.checkedOutAt.getTime());
    return {
      kind,
      header: ["Data wydania", "Osoba", "Auto", "Nr rejestracyjny", "Licznik od", "Licznik do", "Km", "Szacowany koszt zł"],
      numeric: [false, false, false, false, true, true, true, true],
      rows: rows.map((u) => [
        { kind: "date", value: u.checkedOutAt },
        text(u.person),
        text(u.vehicle.name),
        text(u.vehicle.plate),
        n(u.odoFrom, 1),
        n(u.odoTo, 1),
        n(u.km, 1),
        n(u.cost, 2),
      ]),
      total: [text("SUMA"), text(null), text(null), text(null), n(null, 1), n(null, 1), n(totalKm, 1), n(totalCost, 2)],
      notes,
    };
  }

  // osoba-auto (D-044)
  const rows = [...groupBy(usages, (u) => `${u.userId}|${u.vehicle.id}`).values()]
    .map((g) => ({
      person: g[0]!.person,
      v: g[0]!.vehicle,
      uses: g.length,
      km: roundKm(sum(g.map((u) => u.km))),
      price: uniformPrice(g),
      cost: roundMoney(sum(g.map((u) => u.cost))),
    }))
    .sort((a, b) => byPl(a.person, b.person) || byPl(a.v.name, b.v.name));
  return {
    kind,
    header: ["Osoba", "Auto", "Nr rejestracyjny", "Liczba użyć", "Km", "Spalanie na 100 km", "Cena zł za jednostkę", "Szacowany koszt zł"],
    numeric: [false, false, false, true, true, true, true, true],
    rows: rows.map((r) => [
      text(r.person),
      text(r.v.name),
      text(r.v.plate),
      n(r.uses, 0),
      n(r.km, 1),
      n(r.v.consumption, 2, unitOf(r.v)),
      n(r.price ?? null, 2, `zł/${unitOf(r.v)}`),
      n(r.cost, 2),
    ]),
    total: [text("SUMA"), text(null), text(null), n(usages.length, 0), n(totalKm, 1), n(null, 2), n(null, 2), n(totalCost, 2)],
    notes,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Okres
// ---------------------------------------------------------------------------------------------------------------------

// Okres z parametrów URL; najwyżej 366 dni. Domyślnie (F-7): 1.–10. dnia miesiąca poprzedni pełny miesiąc (wtedy
// księgowość zamyka miesiąc), później od początku bieżącego miesiąca do dziś.
const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export type CostPeriod = { from: string; to: string; start: Date; end: Date };
export const CLOSING_DAYS = 10;

export function defaultPeriod(now: Date): { from: string; to: string } {
  const today = warsawDate(now);
  if (Number(today.slice(8, 10)) <= CLOSING_DAYS) {
    const month = addMonths(warsawMonth(now), -1);
    return { from: `${month}-01`, to: addDays(`${today.slice(0, 8)}01`, -1) };
  }
  return { from: `${today.slice(0, 8)}01`, to: today };
}

// Miesiąc jako skrót okresu od–do: pełny miesiąc, bieżący do dziś.
export function monthPeriod(month: string, now: Date): { from: string; to: string } {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const today = warsawDate(now);
  return { from: `${month}-01`, to: last < today ? last : today };
}

export function costPeriod(fromRaw: unknown, toRaw: unknown, now: Date): CostPeriod | { error: string } {
  const fallback = defaultPeriod(now);
  const from = fromRaw === undefined || fromRaw === "" ? fallback.from : fromRaw;
  const to = toRaw === undefined || toRaw === "" ? fallback.to : toRaw;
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

// ---------------------------------------------------------------------------------------------------------------------
// Użycia: km i koszt (czysta funkcja, testy jednostkowe)
// ---------------------------------------------------------------------------------------------------------------------

export type UsageSource = {
  usageId: string;
  reservationId: string;
  vehicleId: string;
  userId: string;
  person: string;
  checkedOutAt: Date;
  checkedInAt: Date | null;
  readings: { km: number; voided: boolean }[]; // odczyty licznika przy wydaniu i zwrocie tego użycia
};
export type DriveSource = { reservationId: string; distanceKm: number; odometerStartKm: number | null; odometerEndKm: number | null };
export type PriceSource = { vehicleId: string; validFrom: string; price: number }; // validFrom: data lokalna YYYY-MM-DD

// Cena w dniu wydania (Europe/Warsaw): najnowszy wpis z datą nie późniejszą; użycie sprzed pierwszego wpisu bierze
// najstarszy (ceny wpisywane od wdrożenia historii); auto bez historii: cena z danych auta.
function priceResolver(prices: PriceSource[], vehicleById: Map<string, CostVehicle>) {
  const byVehicle = new Map<string, PriceSource[]>();
  for (const p of prices) byVehicle.set(p.vehicleId, [...(byVehicle.get(p.vehicleId) ?? []), p]);
  for (const list of byVehicle.values()) list.sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  return (vehicleId: string, at: Date): number | null => {
    const list = byVehicle.get(vehicleId);
    if (!list?.length) return vehicleById.get(vehicleId)?.price ?? null;
    const day = warsawDate(at);
    let price = list[0]!.price;
    for (const p of list) if (p.validFrom <= day) price = p.price;
    return price;
  };
}

export function buildUsages(sources: UsageSource[], vehicles: CostVehicle[], drives: DriveSource[], prices: PriceSource[] = []): CostUsage[] {
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));
  const priceAt = priceResolver(prices, vehicleById);
  // Dwa konta z tym samym imieniem: etykieta z numerem (1), (2) w stałej kolejności kont, żeby wiersze raportu
  // (grupowane po koncie) się różniły. Bez e-maila: raport i CSV idą do księgowości (ulepszenie 11).
  const usersByLabel = new Map<string, string[]>();
  for (const u of sources) {
    const ids = usersByLabel.get(u.person) ?? [];
    if (!ids.includes(u.userId)) usersByLabel.set(u.person, [...ids, u.userId]);
  }
  const labelOf = (u: UsageSource) => {
    const ids = [...(usersByLabel.get(u.person) ?? [])].sort();
    return ids.length > 1 ? `${u.person} (${ids.indexOf(u.userId) + 1})` : u.person;
  };
  const drivesByReservation = new Map<string, DriveSource[]>();
  for (const d of drives) drivesByReservation.set(d.reservationId, [...(drivesByReservation.get(d.reservationId) ?? []), d]);

  return sources.flatMap((u): CostUsage[] => {
    const vehicle = vehicleById.get(u.vehicleId);
    if (!vehicle) return [];
    let odoFrom: number | null = null;
    let odoTo: number | null = null;
    let km: number | null = null;
    const ds = vehicle.kind === "ev" ? (drivesByReservation.get(u.reservationId) ?? []) : [];
    if (ds.length > 0) {
      // Tesla z Tessie: km i licznik z przejazdów przypisanych do rezerwacji.
      const starts = ds.map((d) => d.odometerStartKm).filter((x): x is number => x != null);
      const ends = ds.map((d) => d.odometerEndKm).filter((x): x is number => x != null);
      odoFrom = starts.length ? Math.min(...starts) : null;
      odoTo = ends.length ? Math.max(...ends) : null;
      km = roundKm(sum(ds.map((d) => d.distanceKm)));
    } else {
      // Odczyty przy wydaniu i zwrocie tego użycia (unieważnione pomijamy). Tesla bez przejazdów (produkcja bez
      // Tessie, D-035) też liczy się z licznika; bez odczytów km nie ma, a nie jest zerem (F-1).
      const kms = u.readings.filter((r) => !r.voided).map((r) => r.km);
      odoFrom = kms.length ? Math.min(...kms) : null;
      odoTo = u.checkedInAt && kms.length >= 2 ? Math.max(...kms) : null;
      km = odoFrom != null && odoTo != null ? roundKm(odoTo - odoFrom) : null;
    }
    const price = priceAt(vehicle.id, u.checkedOutAt);
    return [
      {
        usageId: u.usageId,
        checkedOutAt: u.checkedOutAt,
        userId: u.userId,
        person: labelOf(u),
        vehicle,
        returned: u.checkedInAt !== null,
        odoFrom,
        odoTo,
        km,
        price,
        cost: costOf(km, vehicle.consumption, price),
      },
    ];
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Dane z bazy
// ---------------------------------------------------------------------------------------------------------------------

const num = z.union([z.number(), z.string()]).transform(Number);
const VehicleRow = z.object({
  id: z.guid(),
  name: z.string(),
  plate: z.string(),
  kind: z.enum(["ice", "ev"]),
  fuel_norm_l_100km: num.nullable(),
  energy_kwh_100km: num.nullable(),
  fuel_price_pln: num.nullable(),
});
// Osoba w raporcie: nazwa wyświetlana, bez e-maila także przy pustej nazwie (przegląd S-16); te same nazwy rozróżnia
// numer przy budowie użyć (buildUsages).
export function personLabel(p: { display_name: string | null } | null): string {
  if (!p) return "konto usunięte";
  return p.display_name?.trim() || "osoba bez nazwy";
}
const person = z.object({ display_name: z.string().nullable() }).nullable().transform(personLabel);
const UsageRow = z.object({
  id: z.guid(),
  checked_out_at: z.string(),
  checked_in_at: z.string().nullable(),
  readings: z.array(z.object({ km: num, voided_at: z.string().nullable() })),
  reservation: z.object({ id: z.guid(), user_id: z.guid(), person, vehicle_id: z.guid() }),
});
const DriveRow = z.object({ reservation_id: z.guid(), distance_km: num, odometer_start_km: num.nullable(), odometer_end_km: num.nullable() });
const CardRow = z.object({ vehicle_id: z.guid(), amount_pln: num });
const PriceRow = z.object({ vehicle_id: z.guid(), valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), price_pln: num });

const PAGE = 1000;
const MAX_ROWS = 50_000;

function fail(what: string, error: { code?: string } | null): never {
  console.error(`costs: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

async function paged<T>(what: string, schema: z.ZodType<T>, query: (a: number, b: number) => PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    if (offset >= MAX_ROWS) fail(`${what}: ponad limit raportu`, null);
    const { data, error } = await query(offset, offset + PAGE - 1);
    if (error) fail(what, error);
    const parsed = z.array(schema).safeParse(data);
    if (!parsed.success) fail(what, null);
    out.push(...parsed.data);
    if (parsed.data.length < PAGE) return out;
  }
}

export async function loadCostData(supabase: Supabase, start: Date, end: Date): Promise<CostData> {
  const [vehicleRows, usageRows, cardRows, priceRows] = await Promise.all([
    paged("vehicles", VehicleRow, (a, b) =>
      supabase.from("vehicles").select("id, name, plate, kind, fuel_norm_l_100km, energy_kwh_100km, fuel_price_pln").order("id").range(a, b),
    ),
    paged("usages", UsageRow, (a, b) =>
      supabase
        .from("vehicle_usages")
        .select(
          "id, checked_out_at, checked_in_at, readings:odometer_readings(km, voided_at), " +
            "reservation:reservations!inner(id, user_id, vehicle_id, person:profiles!reservations_user_id_fkey(display_name))",
        )
        .gte("checked_out_at", start.toISOString())
        .lt("checked_out_at", end.toISOString())
        .order("checked_out_at")
        .order("id")
        .range(a, b),
    ),
    paged("fuel transactions", CardRow, (a, b) =>
      supabase
        .from("fuel_transactions")
        .select("vehicle_id, amount_pln")
        .gte("occurred_at", start.toISOString())
        .lt("occurred_at", end.toISOString())
        .order("id")
        .range(a, b),
    ),
    // Historia cen (D-049): mała tabela, całość (cena sprzed okresu może obowiązywać w okresie).
    paged("prices", PriceRow, (a, b) => supabase.from("vehicle_prices").select("vehicle_id, valid_from, price_pln").order("id").range(a, b)),
  ]);

  const vehicles: CostVehicle[] = vehicleRows.map((v) => ({
    id: v.id,
    name: v.name,
    plate: v.plate,
    kind: v.kind,
    consumption: v.kind === "ice" ? v.fuel_norm_l_100km : v.energy_kwh_100km,
    price: v.fuel_price_pln,
  }));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));

  // Tesla: km i licznik z przejazdów przypisanych do rezerwacji (tesla_drives.reservation_id).
  const evReservations = usageRows.filter((u) => vehicleById.get(u.reservation.vehicle_id)?.kind === "ev").map((u) => u.reservation.id);
  const drives = new Map<string, z.infer<typeof DriveRow>[]>();
  for (let i = 0; i < evReservations.length; i += 200) {
    const { data, error } = await supabase
      .from("tesla_drives")
      .select("reservation_id, distance_km, odometer_start_km, odometer_end_km")
      .in("reservation_id", evReservations.slice(i, i + 200))
      .limit(MAX_ROWS);
    if (error) fail("drives", error);
    const parsed = z.array(DriveRow).safeParse(data);
    if (!parsed.success) fail("drives", null);
    for (const d of parsed.data) drives.set(d.reservation_id, [...(drives.get(d.reservation_id) ?? []), d]);
  }

  const cardPlnByVehicle = new Map<string, number>();
  for (const t of cardRows) cardPlnByVehicle.set(t.vehicle_id, (cardPlnByVehicle.get(t.vehicle_id) ?? 0) + t.amount_pln);

  const sources: UsageSource[] = usageRows.map((u) => ({
    usageId: u.id,
    reservationId: u.reservation.id,
    vehicleId: u.reservation.vehicle_id,
    userId: u.reservation.user_id,
    person: u.reservation.person,
    checkedOutAt: new Date(u.checked_out_at),
    checkedInAt: u.checked_in_at ? new Date(u.checked_in_at) : null,
    readings: u.readings.map((r) => ({ km: r.km, voided: r.voided_at !== null })),
  }));
  const driveSources: DriveSource[] = [...drives.values()].flat().map((d) => ({
    reservationId: d.reservation_id,
    distanceKm: d.distance_km,
    odometerStartKm: d.odometer_start_km,
    odometerEndKm: d.odometer_end_km,
  }));
  const prices: PriceSource[] = priceRows.map((p) => ({ vehicleId: p.vehicle_id, validFrom: p.valid_from, price: p.price_pln }));
  const usages = buildUsages(sources, vehicles, driveSources, prices);

  return { usages, vehicles, cardPlnByVehicle };
}
