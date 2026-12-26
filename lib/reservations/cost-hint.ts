import { costOf } from "@/lib/reports/costs";

// Podpowiedź tańszego auta (D-058): szacunek = km × spalanie na 100 km × bieżąca cena auta (te same kolumny, które
// pracownik już czyta w vehicles; historia cen zostaje dla admina i księgowości). Auta zajęte w wybranym terminie
// pomijamy; „najtańsze” to najniższy szacunek wśród wolnych z ceną i spalaniem.

export const KM_MAX = 5000;

export type CostHintVehicle = { id: string; name: string; kind: "ice" | "ev"; consumption: number | null; price: number | null };
export type CostHint = { id: string; name: string; kind: "ice" | "ev"; cost: number | null; cheapest: boolean };

export function parseKm(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,4}$/.test(raw.trim())) return null;
  const km = Number(raw.trim());
  return km >= 1 && km <= KM_MAX ? km : null;
}

export function costHints(vehicles: CostHintVehicle[], km: number, busyIds: ReadonlySet<string>): CostHint[] {
  const free = vehicles.filter((v) => !busyIds.has(v.id)).map((v) => ({ id: v.id, name: v.name, kind: v.kind, cost: costOf(km, v.consumption, v.price) }));
  const known = free.filter((v) => v.cost !== null).map((v) => v.cost!);
  const min = known.length ? Math.min(...known) : null;
  return free
    .map((v) => ({ ...v, cheapest: min !== null && v.cost === min }))
    .sort((a, b) => (a.cost ?? Number.POSITIVE_INFINITY) - (b.cost ?? Number.POSITIVE_INFINITY) || a.name.localeCompare(b.name, "pl"));
}
