import { TessieCharge, TessieDrive, type TessieState } from "./schemas";

// Mapowanie danych Tessie na wiersze bazy (allowlista, Z-14). Wynik zawiera wyłącznie pola z typów poniżej:
// bez współrzędnych, adresów, ścieżek i prędkości. Kolumn na nie nie ma też w schemacie (migracja F3).

export const MILES_TO_KM = 1.609344;

export type CompanyLocation = { lat: number; lng: number; radiusM: number };

// TESSIE_COMPANY_LOCATION="szerokość,długość[,promień w m]" — położenie ładowarki firmowej (nie dane osobowe).
// Służy tylko do zaklasyfikowania ładowania jako firmowe (R-07); współrzędne ładowań nie są zapisywane.
export function parseCompanyLocation(value: string | undefined): CompanyLocation | null {
  if (!value) return null;
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !Number.isFinite(p))) return null;
  const [lat, lng, radiusM = 200] = parts as [number, number, number?];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || radiusM <= 0 || radiusM > 5000) return null;
  return { lat, lng, radiusM };
}

export type MappedDrive = {
  external_id: string;
  started_at: string;
  ended_at: string;
  distance_km: number;
  odometer_start_km: number | null;
  odometer_end_km: number | null;
};

export type MappedCharge = {
  external_id: string;
  started_at: string;
  ended_at: string;
  energy_kwh: number;
  cost_pln: number | null;
  charger_type: "company" | "supercharger" | "other";
};

export type MappedReading = { read_at: string; km: number };

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const iso = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString();

export function mapDrives(records: readonly unknown[]): { drives: MappedDrive[]; invalid: number } {
  const drives: MappedDrive[] = [];
  let invalid = 0;
  for (const record of records) {
    const parsed = TessieDrive.safeParse(record);
    if (!parsed.success) {
      invalid++;
      continue;
    }
    const d = parsed.data;
    drives.push({
      external_id: `tessie-drive-${d.id}`,
      started_at: iso(d.started_at),
      ended_at: iso(d.ended_at),
      distance_km: round(d.odometer_distance, 1),
      odometer_start_km: null,
      odometer_end_km: null,
    });
  }
  return { drives, invalid };
}

// Odległość po kole wielkim (m). Wystarczy do sprawdzenia, czy ładowarka stoi przy firmie.
function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

// Typ ładowarki: Supercharger z flagi Tessie; firmowa, gdy miejsce ładowania leży w promieniu firmy; inaczej inna.
// Współrzędne są używane tylko tutaj i nie wychodzą z funkcji.
export function chargerType(charge: TessieCharge, company: CompanyLocation | null): MappedCharge["charger_type"] {
  if (charge.is_supercharger) return "supercharger";
  if (company && charge.latitude != null && charge.longitude != null
      && distanceM(charge.latitude, charge.longitude, company.lat, company.lng) <= company.radiusM) {
    return "company";
  }
  return "other";
}

export function mapCharges(records: readonly unknown[], company: CompanyLocation | null): { charges: MappedCharge[]; invalid: number } {
  const charges: MappedCharge[] = [];
  let invalid = 0;
  for (const record of records) {
    const parsed = TessieCharge.safeParse(record);
    if (!parsed.success) {
      invalid++;
      continue;
    }
    const c = parsed.data;
    charges.push({
      external_id: `tessie-charge-${c.id}`,
      started_at: iso(c.started_at),
      ended_at: iso(c.ended_at),
      energy_kwh: round(c.energy_added, 2),
      // Waluta kosztu to ustawienie konta Tessie; zakładamy PLN [Z].
      cost_pln: c.cost == null ? null : round(c.cost, 2),
      charger_type: chargerType(c, company),
    });
  }
  return { charges, invalid };
}

export type OdometerState = { km: number; at: Date; parked: boolean };

// Jednostka licznika z /state (dokumentacja jej nie podaje, D-012): TESSIE_ODOMETER_UNIT, w trybie real bez
// wartości domyślnej (przegląd F7, M3). Zła jednostka dałaby odczyt ×1,6 i zablokowała łańcuch tesla_api.
export type OdometerUnit = "mi" | "km";

export function parseOdometerUnit(value: string | undefined): OdometerUnit | null {
  return value === "mi" || value === "km" ? value : null;
}

// /state: licznik w jednostce z konfiguracji → km z dokładnością 0,1. Znacznik czasu w ms (przykład
// w dokumentacji); wartość w sekundach też przyjmujemy.
export function odometerFromState(state: TessieState, unit: OdometerUnit): OdometerState {
  const ts = state.vehicle_state.timestamp;
  const shift = state.drive_state?.shift_state ?? null;
  return {
    km: round(state.vehicle_state.odometer * (unit === "mi" ? MILES_TO_KM : 1), 1),
    at: new Date(ts > 1e12 ? ts : ts * 1000),
    parked: shift === null || shift === "P",
  };
}

// Kotwiczenie licznika (D-012): przejazdy nie mają licznika bezwzględnego, więc liczymy go od odczytu z /state
// wstecz: koniec ostatniego przejazdu = licznik auta, początek = koniec − km, koniec poprzedniego = początek
// następnego. Bez kotwicy (liczniki null), gdy auto jedzie (trwający przejazd nie jest jeszcze na liście), gdy
// ostatni przejazd skończył się po odczycie albo gdy wynik wyszedłby ujemny. Przejazd pominięty przez Tessie
// przesuwa licznik wcześniejszych przejazdów; R-05 i tak ma tolerancję, a różnica jest widoczna w porównaniu.
export function anchorOdometer(drives: readonly MappedDrive[], odometer: OdometerState | null): MappedDrive[] {
  const sorted = [...drives].sort((a, b) => a.started_at.localeCompare(b.started_at));
  const last = sorted.at(-1);
  if (!odometer || !odometer.parked || !last || Date.parse(last.ended_at) > odometer.at.getTime()) return sorted;

  const anchored: MappedDrive[] = [];
  let end = odometer.km;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const drive = sorted[i]!;
    const start = end - drive.distance_km;
    if (start < 0) return sorted;
    anchored.unshift({ ...drive, odometer_start_km: round(start, 1), odometer_end_km: round(end, 1) });
    end = start;
  }
  return anchored;
}
