import type {
  FuelTransactionFacts,
  ReservationFacts,
  RuleInput,
  TeslaChargeFacts,
  TeslaDriveFacts,
  UsageFacts,
  VehicleFacts,
} from "@/lib/rules/types";
import { localToInstant } from "@/lib/time";

// Dane z tabel treści zadania jako fakty dla reguł (test golden, D-008). Identyfikatory takie same jak
// w supabase/seed.sql, więc test API (tests/api/rules-engine.test.ts) porównuje te same alerty z bazą od zera.
// Arkusz nie podaje chwili utworzenia rezerwacji: każda powstała dzień przed początkiem [Z] (D-032). Rezerwacje
// zakończone zwrotem o czasie, licznik przy wydaniu i zwrocie z arkusza. Ładowania: zadanie podaje tylko początek.

export const id = (prefix: number, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const OCTAVIA = "10000000-0000-4000-8000-000000000001";
export const COROLLA = "10000000-0000-4000-8000-000000000002";
export const FABIA = "10000000-0000-4000-8000-000000000003";
export const TESLA = "10000000-0000-4000-8000-000000000004";

export const ANNA = id(2, 1);
export const TOMASZ = id(2, 2);
export const EWA = id(2, 3);
export const MAREK = id(2, 4);

export function at(date: string, time: string): Date {
  const r = localToInstant(date, time);
  if (!r.ok) throw new Error(`zła data w danych zadania: ${date} ${time}`);
  return r.instant;
}

export const VEHICLES: VehicleFacts[] = [
  { id: OCTAVIA, name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice", tankCapacityL: 50, fuelNormL100km: 6.5 },
  { id: COROLLA, name: "Toyota Corolla", plate: "RZ 2345B", kind: "ice", tankCapacityL: 50, fuelNormL100km: 6.0 },
  { id: FABIA, name: "Skoda Fabia", plate: "RZ 3456C", kind: "ice", tankCapacityL: 45, fuelNormL100km: 5.8 },
  { id: TESLA, name: "Tesla Model 3", plate: "RZ 7777E", kind: "ev", tankCapacityL: null, fuelNormL100km: null },
];

// [n, auto, osoba, dzień, od, do, cel, licznik start, licznik koniec]
export const SHEET = [
  [1, OCTAVIA, ANNA, "2026-11-02", "08:00", "12:30", "Klient w Tarnowie", 45000, 45170],
  [2, OCTAVIA, TOMASZ, "2026-11-03", "08:00", "16:00", "Oddział firmy", 45170, 45360],
  [3, OCTAVIA, EWA, "2026-11-05", "09:00", "11:00", "Klient w Rzeszowie", 45360, 45395],
  [4, OCTAVIA, TOMASZ, "2026-11-06", "12:00", "18:00", "Oddział firmy", 45395, 45585],
  [5, OCTAVIA, ANNA, "2026-11-09", "08:00", "13:00", "Klient w Tarnowie", 45915, 46085],
  [6, OCTAVIA, MAREK, "2026-11-10", "08:00", "17:00", "Oddział firmy", 46085, 46275],
  [7, OCTAVIA, TOMASZ, "2026-11-12", "08:00", "16:00", "Klient w Tarnowie", 46275, 46445],
  [8, OCTAVIA, EWA, "2026-11-13", "10:00", "12:00", "Urząd w Rzeszowie", 46445, 46465],
  [11, TESLA, EWA, "2026-11-16", "08:00", "15:00", "Oddział firmy", 12400, 12590],
  [12, TESLA, TOMASZ, "2026-11-17", "09:00", "17:00", "Klient w Tarnowie", 12590, 12760],
  [13, TESLA, ANNA, "2026-11-19", "08:00", "12:00", "Klient w Rzeszowie", 12760, 12790],
] as const;

export const RESERVATIONS: ReservationFacts[] = SHEET.map(([n, vehicleId, userId, date, from, to]) => {
  const start = at(date, from);
  return {
    id: id(3, n),
    vehicleId,
    userId,
    start,
    end: at(date, to),
    periodSetAt: new Date(start.getTime() - 24 * 3_600_000),
    status: "returned",
  };
});

// Zwrot wpisuje osoba z rezerwacji (arkusz nie podaje innej).
const SHEET_PEOPLE = new Map<number, string>(SHEET.map(([n, , userId]) => [n, userId]));

// Odczyt przy wydaniu: id(5, n·10 + 1), przy zwrocie: id(5, n·10 + 2).
export const USAGES: UsageFacts[] = SHEET.map(([n, vehicleId, , date, from, to, , kmStart, kmEnd]) => ({
  id: id(4, n),
  reservationId: id(3, n),
  vehicleId,
  checkedOutAt: at(date, from),
  checkedInAt: at(date, to),
  checkedInBy: SHEET_PEOPLE.get(n)!,
  readings: [
    { id: id(5, n * 10 + 1), readAt: at(date, from), km: kmStart, voided: false },
    { id: id(5, n * 10 + 2), readAt: at(date, to), km: kmEnd, voided: false },
  ],
}));

// [n, dzień, godzina, stacja, litry, kwota, podpis]
export const FUEL = [
  [1, "2026-11-03", "08:10", "Orlen, Rzeszów", 38, 231.8, "Tomasz R."],
  [2, "2026-11-07", "10:15", "Shell, Kraków", 52, 317.2, "Tomasz R."],
  [3, "2026-11-10", "07:50", "Orlen, Rzeszów", 35, 213.5, "Marek W."],
  [4, "2026-11-12", "15:30", "Orlen, Tarnów", 41, 250.1, "Tomasz R."],
  [5, "2026-11-13", "21:10", "Orlen, Rzeszów", 48, 292.8, "Tomasz R."],
] as const;

export const FUEL_TRANSACTIONS: FuelTransactionFacts[] = FUEL.map(([n, date, time, station, l, amount]) => ({
  id: id(6, n),
  vehicleId: OCTAVIA,
  cardLast4: "4417",
  occurredAt: at(date, time),
  station,
  liters: l,
  amountPln: amount,
}));

// [n, dzień startu, start, dzień końca, koniec, km, licznik po przejeździe]
export const DRIVES = [
  [1, "2026-11-16", "08:05", "2026-11-16", "09:50", 94, 12494],
  [2, "2026-11-16", "13:10", "2026-11-16", "14:55", 96, 12590],
  [3, "2026-11-17", "09:10", "2026-11-17", "10:15", 85, 12675],
  [4, "2026-11-17", "15:40", "2026-11-17", "16:45", 86, 12761],
  [5, "2026-11-17", "20:30", "2026-11-17", "22:10", 162, 12923],
  [6, "2026-11-18", "07:20", "2026-11-18", "09:05", 165, 13088],
  [7, "2026-11-19", "08:15", "2026-11-19", "08:40", 15, 13103],
  [8, "2026-11-19", "11:20", "2026-11-19", "11:40", 15, 13118],
] as const;

export const TESLA_DRIVES: TeslaDriveFacts[] = DRIVES.map(([n, d1, t1, d2, t2, distance, odometerEnd]) => ({
  id: id(7, n),
  vehicleId: TESLA,
  startedAt: at(d1, t1),
  endedAt: at(d2, t2),
  distanceKm: distance,
  odometerStartKm: odometerEnd - distance,
  odometerEndKm: odometerEnd,
}));

export const TESLA_CHARGES: TeslaChargeFacts[] = [
  { id: id(8, 1), vehicleId: TESLA, startedAt: at("2026-11-16", "15:10"), endedAt: at("2026-11-16", "15:10"), energyKwh: 36, costPln: 28.8, chargerType: "company" },
  { id: id(8, 2), vehicleId: TESLA, startedAt: at("2026-11-17", "22:20"), endedAt: at("2026-11-17", "22:20"), energyKwh: 38, costPln: 95, chargerType: "supercharger" },
];

export const TASK_INPUT: RuleInput = {
  asOf: new Date("2026-12-01T00:00:00Z"), // po wszystkich danych z zadania
  vehicles: VEHICLES,
  cards: [{ vehicleId: OCTAVIA, last4: "4417", active: true }],
  reservations: RESERVATIONS,
  usages: USAGES,
  apiReadings: [],
  fuelTransactions: FUEL_TRANSACTIONS,
  teslaDrives: TESLA_DRIVES,
  teslaCharges: TESLA_CHARGES,
};
