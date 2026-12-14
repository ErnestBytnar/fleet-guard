import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTstzRange } from "@/lib/time";
import type {
  ApiReadingFacts,
  FuelTransactionFacts,
  ReservationFacts,
  RuleInput,
  TeslaChargeFacts,
  TeslaDriveFacts,
  UsageFacts,
  VehicleFacts,
} from "./types";

// Ładowanie faktów dla reguł z bazy (klient z kluczem secret, lib/rules/engine.ts). Zakres: zdarzenia, odczyty
// i użycia od `from` (początek miesiąca), rezerwacje trwające po `from`. Odczyt sprzed zakresu nie ogranicza
// licznika, więc wynik na brzegu zakresu jest najwyżej łagodniejszy, nigdy surowszy. Zapytania stronicowane:
// PostgREST zwraca najwyżej 1000 wierszy naraz.

const PAGE = 1000;

type Row = Record<string, unknown>;

async function all(
  client: SupabaseClient,
  table: string,
  columns: string,
  orderBy: readonly string[],
  filter?: (q: QueryBuilder) => QueryBuilder,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += PAGE) {
    let query = client.from(table).select(columns) as unknown as QueryBuilder;
    if (filter) query = filter(query);
    for (const column of orderBy) query = query.order(column);
    const { data, error } = await query.range(offset, offset + PAGE - 1);
    if (error) throw new Error(`Nie udało się wczytać danych (${table}): ${error.code ?? "?"}`);
    rows.push(...(data as Row[]));
    if (data.length < PAGE) return rows;
  }
}

// Wąski typ łańcucha zapytań PostgREST używany tutaj (filtr po dacie, kolejność, strona).
type QueryBuilder = {
  gte(column: string, value: string): QueryBuilder;
  overlaps(column: string, value: string): QueryBuilder;
  order(column: string): QueryBuilder;
  range(from: number, to: number): PromiseLike<{ data: unknown[]; error: { code?: string } | null }>;
};

const date = (v: unknown) => new Date(String(v));
const num = (v: unknown) => Number(v);
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// asOf: chwila stanu faktów (auto bez zwrotu w R-09 liczone „do teraz”).
export async function loadFacts(client: SupabaseClient, from: Date, asOf: Date = new Date()): Promise<RuleInput> {
  const since = from.toISOString();
  const [vehicles, cards, reservations, usages, readings, fuel, drives, charges] = await Promise.all([
    all(client, "vehicles", "id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km", ["id"]),
    // id karty nie jest potrzebne regułom (i nie ma go w uprawnieniach service_role): kolejność po aucie i numerze.
    all(client, "fuel_cards", "vehicle_id, last4, is_active", ["vehicle_id", "last4", "is_active"]),
    // Rezerwacja trwająca w zakresie, nawet utworzona dużo wcześniej.
    all(client, "reservations", "id, vehicle_id, user_id, created_by, period, status, period_set_at", ["id"], (q) => q.overlaps("period", `[${since},infinity)`)),
    all(client, "vehicle_usages", "id, reservation_id, checked_out_at, checked_in_at, checked_in_by", ["id"], (q) => q.gte("checked_out_at", since)),
    all(client, "odometer_readings", "id, vehicle_id, usage_id, read_at, km, source, voided_at", ["id"], (q) => q.gte("read_at", since)),
    all(client, "fuel_transactions", "id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln", ["id"], (q) => q.gte("occurred_at", since)),
    all(client, "tesla_drives", "id, vehicle_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km", ["id"], (q) => q.gte("started_at", since)),
    all(client, "tesla_charges", "id, vehicle_id, started_at, ended_at, energy_kwh, cost_pln, charger_type", ["id"], (q) => q.gte("started_at", since)),
  ]);

  const reservationFacts: ReservationFacts[] = reservations.map((r) => ({
    id: String(r.id),
    vehicleId: String(r.vehicle_id),
    userId: String(r.user_id),
    createdBy: r.created_by == null ? null : String(r.created_by),
    ...parseTstzRange(String(r.period)),
    periodSetAt: date(r.period_set_at),
    status: r.status as ReservationFacts["status"],
  }));
  const vehicleOf = new Map(reservationFacts.map((r) => [r.id, r.vehicleId]));

  const manual = readings.filter((r) => r.source === "manual" && r.usage_id);
  const usageFacts: UsageFacts[] = usages
    .filter((u) => vehicleOf.has(String(u.reservation_id)))
    .map((u) => ({
      id: String(u.id),
      reservationId: String(u.reservation_id),
      vehicleId: vehicleOf.get(String(u.reservation_id))!,
      checkedOutAt: date(u.checked_out_at),
      checkedInAt: u.checked_in_at ? date(u.checked_in_at) : null,
      checkedInBy: u.checked_in_by ? String(u.checked_in_by) : null,
      readings: manual
        .filter((r) => r.usage_id === u.id)
        .map((r) => ({ id: String(r.id), readAt: date(r.read_at), km: num(r.km), voided: r.voided_at !== null })),
    }));

  const apiReadings: ApiReadingFacts[] = readings
    .filter((r) => r.source === "tesla_api" && r.voided_at === null)
    .map((r) => ({ id: String(r.id), vehicleId: String(r.vehicle_id), readAt: date(r.read_at), km: num(r.km) }));

  return {
    asOf,
    vehicles: vehicles.map(
      (v): VehicleFacts => ({
        id: String(v.id),
        name: String(v.name),
        plate: String(v.plate),
        kind: v.kind as VehicleFacts["kind"],
        tankCapacityL: numOrNull(v.tank_capacity_l),
        fuelNormL100km: numOrNull(v.fuel_norm_l_100km),
      }),
    ),
    cards: cards.map((c) => ({ vehicleId: String(c.vehicle_id), last4: String(c.last4), active: Boolean(c.is_active) })),
    reservations: reservationFacts,
    usages: usageFacts,
    apiReadings,
    fuelTransactions: fuel.map(
      (t): FuelTransactionFacts => ({
        id: String(t.id),
        vehicleId: String(t.vehicle_id),
        cardLast4: String(t.card_last4),
        occurredAt: date(t.occurred_at),
        station: String(t.station),
        liters: num(t.liters),
        amountPln: num(t.amount_pln),
      }),
    ),
    teslaDrives: drives.map(
      (d): TeslaDriveFacts => ({
        id: String(d.id),
        vehicleId: String(d.vehicle_id),
        startedAt: date(d.started_at),
        endedAt: date(d.ended_at),
        distanceKm: num(d.distance_km),
        odometerStartKm: numOrNull(d.odometer_start_km),
        odometerEndKm: numOrNull(d.odometer_end_km),
      }),
    ),
    teslaCharges: charges.map(
      (c): TeslaChargeFacts => ({
        id: String(c.id),
        vehicleId: String(c.vehicle_id),
        startedAt: date(c.started_at),
        endedAt: date(c.ended_at),
        energyKwh: num(c.energy_kwh),
        costPln: numOrNull(c.cost_pln),
        chargerType: c.charger_type as TeslaChargeFacts["chargerType"],
      }),
    ),
  };
}
