import { localToInstant } from "@/lib/time";

// Dane atrapy Tessie: przejazdy i ładowania Tesli z treści zadania (te same co w supabase/seed.sql
// i tests/golden/task-data.ts). Identyfikatory 1–8 i 1–2 dają external_id „tessie-drive-<id>” i „tessie-charge-<id>”
// jak w seedzie, więc synchronizacja na lokalnej bazie rozpoznaje je jako już zapisane.
//
// Współrzędne, adresy i prędkości są tu celowo: prawdziwe API je zwraca, a mapowanie (lib/tessie/map.ts) ma je
// odrzucić. Miejsca są przybliżone [Z]: firma w Rzeszowie, Supercharger w Krakowie.

export const MOCK_VIN = "5YJ3E7EA1PF000777";

// Z-11: atrapa jest wyłączona w produkcji Vercel niezależnie od TESSIE_MODE (konfiguracja i endpoint atrapy).
export function mockAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.TESSIE_MODE === "mock" && env.VERCEL_ENV !== "production";
}

// Firma (ładowarka firmowa) w atrapie. Prawdziwe położenie: TESSIE_COMPANY_LOCATION (lib/tessie/config.ts).
export const MOCK_COMPANY_LOCATION = { lat: 50.0413, lng: 21.999, radiusM: 200 } as const;

const KRAKOW = { lat: 50.0647, lng: 19.945, name: "Kraków, ul. Przykładowa 1" };
const TARNOW = { lat: 50.0121, lng: 20.9858, name: "Tarnów, ul. Przykładowa 2" };
const COMPANY = { lat: MOCK_COMPANY_LOCATION.lat, lng: MOCK_COMPANY_LOCATION.lng, name: "Rzeszów, siedziba firmy" };
const SUPERCHARGER = { lat: 50.0901, lng: 19.9876, name: "Supercharger Kraków" };

type Place = typeof KRAKOW;

function at(date: string, time: string): number {
  const result = localToInstant(date, time);
  if (!result.ok) throw new Error(`Atrapa Tessie: zła data ${date} ${time}`);
  return Math.floor(result.instant.getTime() / 1000);
}

export type MockDrive = { id: number; startedAt: number; endedAt: number; km: number; from: Place; to: Place };
export type MockCharge = {
  id: number;
  startedAt: number;
  endedAt: number;
  kwh: number;
  cost: number;
  supercharger: boolean;
  place: Place;
  odometerKm: number;
};

// Z zadania: dzień, start, koniec, km; licznik po ostatnim przejeździe 13 118 km.
export const MOCK_DRIVES: readonly MockDrive[] = [
  { id: 1, startedAt: at("2026-11-16", "08:05"), endedAt: at("2026-11-16", "09:50"), km: 94, from: COMPANY, to: TARNOW },
  { id: 2, startedAt: at("2026-11-16", "13:10"), endedAt: at("2026-11-16", "14:55"), km: 96, from: TARNOW, to: COMPANY },
  { id: 3, startedAt: at("2026-11-17", "09:10"), endedAt: at("2026-11-17", "10:15"), km: 85, from: COMPANY, to: TARNOW },
  { id: 4, startedAt: at("2026-11-17", "15:40"), endedAt: at("2026-11-17", "16:45"), km: 86, from: TARNOW, to: COMPANY },
  { id: 5, startedAt: at("2026-11-17", "20:30"), endedAt: at("2026-11-17", "22:10"), km: 162, from: COMPANY, to: KRAKOW },
  { id: 6, startedAt: at("2026-11-18", "07:20"), endedAt: at("2026-11-18", "09:05"), km: 165, from: KRAKOW, to: COMPANY },
  { id: 7, startedAt: at("2026-11-19", "08:15"), endedAt: at("2026-11-19", "08:40"), km: 15, from: COMPANY, to: COMPANY },
  { id: 8, startedAt: at("2026-11-19", "11:20"), endedAt: at("2026-11-19", "11:40"), km: 15, from: COMPANY, to: COMPANY },
];

// Zadanie podaje tylko początek ładowania (koniec = początek, jak w seedzie).
export const MOCK_CHARGES: readonly MockCharge[] = [
  { id: 1, startedAt: at("2026-11-16", "15:10"), endedAt: at("2026-11-16", "15:10"), kwh: 36, cost: 28.8, supercharger: false, place: COMPANY, odometerKm: 12590 },
  { id: 2, startedAt: at("2026-11-17", "22:20"), endedAt: at("2026-11-17", "22:20"), kwh: 38, cost: 95, supercharger: true, place: SUPERCHARGER, odometerKm: 12923 },
];

// Licznik auta (km) po ostatnim przejeździe; /state podaje go w milach (D-012, do potwierdzenia na aucie).
export const MOCK_ODOMETER_KM = 13118;
