import { z } from "zod";
import { num, toCsv } from "@/lib/csv/export";
import type { createClient } from "@/lib/supabase/server";
import { dayBounds, parseTstzRange, type LocalDate } from "@/lib/time";
import { roundMoney, type CostData, type CostPeriod, type CostVehicle } from "./costs";
import { workingDays } from "./holidays";

// Wykorzystanie floty (D-057): dni robocze (pon.–pt. bez świąt ustawowych) z rezerwacją / wszystkie dni robocze
// okresu, km i szacowany koszt z raportu kosztów, koszt/km. Dzień „z rezerwacją”: dowolna nieanulowana rezerwacja
// (zarezerwowana, w użyciu, zwrócona) nakładająca się na dzień lokalny (Europe/Warsaw).

export const LOW_UTILIZATION_PCT = 20;
export type UtilizationReservation = { vehicleId: string; start: Date; end: Date };
export type UtilizationRow = {
  vehicle: CostVehicle;
  daysUsed: number;
  daysTotal: number;
  pct: number | null;
  km: number | null;
  cost: number | null;
  costPerKm: number | null;
  low: boolean;
};

export function utilization(
  period: { from: LocalDate; to: LocalDate },
  vehicles: (CostVehicle & { active: boolean })[],
  reservations: UtilizationReservation[],
  costs: CostData,
): { rows: UtilizationRow[]; days: number } {
  const days = workingDays(period.from, period.to).map((d) => ({ date: d, bounds: dayBounds(d) }));
  const rows: UtilizationRow[] = [];
  for (const v of vehicles) {
    const own = reservations.filter((r) => r.vehicleId === v.id);
    const usages = costs.usages.filter((u) => u.vehicle.id === v.id);
    if (!v.active && own.length === 0 && usages.length === 0) continue;
    const daysUsed = days.filter(({ bounds: [start, end] }) => own.some((r) => r.start < end && r.end > start)).length;
    const kmKnown = usages.filter((u) => u.km != null);
    const km = kmKnown.length ? Math.round(kmKnown.reduce((s, u) => s + u.km!, 0) * 10) / 10 : null;
    const costKnown = usages.filter((u) => u.cost != null);
    const cost = costKnown.length ? roundMoney(costKnown.reduce((s, u) => s + u.cost!, 0)) : null;
    const pct = days.length ? Math.round((daysUsed / days.length) * 1000) / 10 : null;
    rows.push({
      vehicle: v,
      daysUsed,
      daysTotal: days.length,
      pct,
      km,
      cost,
      costPerKm: km && cost != null ? roundMoney(cost / km) : null,
      low: pct !== null && pct < LOW_UTILIZATION_PCT,
    });
  }
  rows.sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0) || a.vehicle.name.localeCompare(b.vehicle.name, "pl"));
  return { rows, days: days.length };
}

export const UTILIZATION_HINT = "rozważ sprzedaż lub najem";

export function utilizationCsv(rows: UtilizationRow[]): string {
  return toCsv(
    ["Auto", "Numer rejestracyjny", "Dni robocze z rezerwacją", "Dni robocze", "Wykorzystanie %", "Km", "Koszt zł (szacunek)", "Koszt zł/km", "Wskazówka"],
    rows.map((r) => [
      r.vehicle.name,
      r.vehicle.plate,
      num(r.daysUsed, 0),
      num(r.daysTotal, 0),
      r.pct === null ? null : num(r.pct, 1),
      r.km === null ? null : num(r.km, 1),
      r.cost === null ? null : num(r.cost, 2),
      r.costPerKm === null ? null : num(r.costPerKm, 2),
      r.low ? UTILIZATION_HINT : "",
    ]),
  );
}

// Dane do raportu: koszty (km, szacunek) + rezerwacje i aktywność aut.
export async function loadUtilization(supabase: Supabase, period: CostPeriod, costs: CostData): Promise<{ rows: UtilizationRow[]; days: number }> {
  const { reservations, active } = await loadUtilizationInputs(supabase, period);
  return utilization(period, costs.vehicles.map((v) => ({ ...v, active: active.get(v.id) ?? false })), reservations, costs);
}

type Supabase = Awaited<ReturnType<typeof createClient>>;
const PAGE = 1000;
const ReservationRow = z.object({ vehicle_id: z.guid(), period: z.string() });
const VehicleActive = z.object({ id: z.guid(), is_active: z.boolean() });

// Rezerwacje nieanulowane nakładające się na okres i aktywność aut (sesja admina albo księgowości, RLS).
export async function loadUtilizationInputs(supabase: Supabase, period: CostPeriod): Promise<{ reservations: UtilizationReservation[]; active: Map<string, boolean> }> {
  const reservations: UtilizationReservation[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from("reservations")
      .select("vehicle_id, period")
      .neq("status", "cancelled")
      .overlaps("period", `[${period.start.toISOString()},${period.end.toISOString()})`)
      .order("id")
      .range(offset, offset + PAGE - 1);
    if (error) {
      console.error("utilization: reservations failed", { code: error.code });
      throw new Error("Nie udało się pobrać rezerwacji.");
    }
    const rows = z.array(ReservationRow).parse(data ?? []);
    for (const r of rows) {
      const range = parseTstzRange(r.period);
      reservations.push({ vehicleId: r.vehicle_id, start: range.start, end: range.end });
    }
    if (rows.length < PAGE) break;
  }
  const { data, error } = await supabase.from("vehicles").select("id, is_active").limit(PAGE);
  if (error) {
    console.error("utilization: vehicles failed", { code: error.code });
    throw new Error("Nie udało się pobrać aut.");
  }
  return { reservations, active: new Map(z.array(VehicleActive).parse(data ?? []).map((v) => [v.id, v.is_active])) };
}
