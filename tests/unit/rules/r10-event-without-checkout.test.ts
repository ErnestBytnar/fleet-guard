import { describe, expect, it } from "vitest";
import { eventWithoutCheckout } from "@/lib/rules/r10-event-without-checkout";
import { evaluate, RULE_TITLES } from "@/lib/rules/registry";
import type { FuelTransactionFacts, ReservationFacts, TeslaChargeFacts, TeslaDriveFacts, UsageFacts } from "@/lib/rules/types";
import { localToInstant } from "@/lib/time";
import { TASK_INPUT } from "../../golden/task-data";
import { facts } from "./facts";

// R-10 (D-037, przegląd F8 ustalenie 2): tankowanie, przejazd albo ładowanie poza firmą w okresie rezerwacji, której
// auta nikt nie wydał (status booked, koniec + 30 min minął). Jeden alert na rezerwację, klucz z ostatnim zdarzeniem.

const TESLA = "10000000-0000-4000-8000-000000000004";
const OCTAVIA = "10000000-0000-4000-8000-000000000001";
const JAN = "20000000-0000-4000-8000-000000000001";
const EWA = "20000000-0000-4000-8000-000000000002";
const ADMIN = "20000000-0000-4000-8000-000000000009";

function at(date: string, time: string): Date {
  const r = localToInstant(date, time);
  if (!r.ok) throw new Error("zła data w teście");
  return r.instant;
}

const vehicles = [
  { id: TESLA, name: "Tesla Model 3", plate: "RZ 7777E", kind: "ev" as const, tankCapacityL: null, fuelNormL100km: null },
  { id: OCTAVIA, name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice" as const, tankCapacityL: 50, fuelNormL100km: 6.5 },
];

// Sobota 21.11 10:00–14:00, Jan, nieodebrana; zarezerwował ją admin.
const booked = (extra: Partial<ReservationFacts> = {}): ReservationFacts => ({
  id: "r1",
  vehicleId: TESLA,
  userId: JAN,
  createdBy: ADMIN,
  start: at("2026-11-21", "10:00"),
  end: at("2026-11-21", "14:00"),
  periodSetAt: at("2026-11-20", "12:00"),
  status: "booked",
  ...extra,
});

const drive = (id: string, from: string, to: string, km = 40, date = "2026-11-21"): TeslaDriveFacts => ({
  id,
  vehicleId: TESLA,
  startedAt: at(date, from),
  endedAt: at(date, to),
  distanceKm: km,
  odometerStartKm: null,
  odometerEndKm: null,
});

const charge = (id: string, time: string, chargerType: TeslaChargeFacts["chargerType"] = "supercharger"): TeslaChargeFacts => ({
  id,
  vehicleId: TESLA,
  startedAt: at("2026-11-21", time),
  endedAt: at("2026-11-21", time),
  energyKwh: 30,
  costPln: 75,
  chargerType,
});

const tx = (id: string, time: string, date = "2026-11-21"): FuelTransactionFacts => ({
  id,
  vehicleId: OCTAVIA,
  cardLast4: "4417",
  occurredAt: at(date, time),
  station: "Orlen, Rzeszów",
  liters: 42,
  amountPln: 256.2,
});

const AFTER = at("2026-11-25", "12:00");

const run = (input: Parameters<typeof facts>[0]) => evaluate(facts({ vehicles, asOf: AFTER, ...input }), [eventWithoutCheckout]);

describe("R-10: zdarzenie w rezerwacji bez wydania", () => {
  it("dwa przejazdy i Supercharger w nieodebranej rezerwacji: jeden alert z wszystkimi zdarzeniami", () => {
    const alerts = run({
      reservations: [booked()],
      teslaDrives: [drive("d1", "10:30", "11:30"), drive("d2", "12:00", "13:00", 55)],
      teslaCharges: [charge("c1", "11:40")],
    });
    expect(alerts).toHaveLength(1);
    const a = alerts[0]!;
    expect(a.ruleCode).toBe("R-10");
    expect(a.vehicleId).toBe(TESLA);
    expect(a.dedupeKey).toBe("R-10:r1:d2");
    expect(a.period).toEqual({ start: at("2026-11-21", "10:30"), end: at("2026-11-21", "13:00") });
    expect(a.evidence).toMatchObject({ reservation_ids: ["r1"], drive_ids: ["d1", "d2"], charge_ids: ["c1"], transaction_ids: [] });
    expect(a.explanation).toContain("nie ma wydania auta");
    expect(a.explanation).toContain("d1");
    expect(a.explanation).toContain("c1");
    expect(a.explanation).toContain("Supercharger");
    expect(a.explanation).toContain("nie mówi, kto używał auta");
    expect(a.explanation).not.toMatch(/kradzie|oszust|winn|sprawc/i);
  });

  it("osoby powiązane: osoba z rezerwacji i admin, który ją utworzył (luka z A2)", () => {
    const [a] = run({ reservations: [booked()], teslaDrives: [drive("d1", "10:30", "11:30")] });
    expect(a?.people).toEqual([
      { userId: JAN, basis: "rezerwacja bez wydania auta obejmująca zdarzenia" },
      { userId: ADMIN, basis: "rezerwację utworzyła inna osoba" },
    ]);
  });

  it("tankowanie Octavii w nieodebranej rezerwacji: alert z transakcją", () => {
    const alerts = run({ reservations: [booked({ vehicleId: OCTAVIA, createdBy: JAN })], fuelTransactions: [tx("t1", "11:15")] });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.evidence).toMatchObject({ transaction_ids: ["t1"], drive_ids: [], charge_ids: [] });
    expect(alerts[0]!.explanation).toContain("42,0 l");
    expect(alerts[0]!.people).toEqual([{ userId: JAN, basis: "rezerwacja bez wydania auta obejmująca zdarzenia" }]);
    expect(alerts[0]!.period).toEqual({ start: at("2026-11-21", "11:15"), end: at("2026-11-21", "11:16") });
  });

  it("zdarzenie w tolerancji 30 min przed początkiem też się liczy (pokrycie jak w R-02, R-06)", () => {
    expect(run({ reservations: [booked()], teslaDrives: [drive("d0", "09:40", "09:55")] })).toHaveLength(1);
  });

  it("kolejne zdarzenie dopisane później zmienia klucz (nowy alert z pełną listą, jak R-01)", () => {
    const first = run({ reservations: [booked()], teslaDrives: [drive("d1", "10:30", "11:30")] });
    const later = run({ reservations: [booked()], teslaDrives: [drive("d1", "10:30", "11:30"), drive("d2", "12:00", "13:00")] });
    expect(first[0]!.dedupeKey).not.toBe(later[0]!.dedupeKey);
  });

  it("bez alertu: tylko ładowanie na ładowarce firmowej (nieodebrane auto stoi w firmie)", () => {
    expect(run({ reservations: [booked()], teslaCharges: [charge("c1", "11:00", "company")] })).toEqual([]);
  });

  it("bez alertu: rezerwacja jeszcze trwa albo skończyła się mniej niż 30 min temu (odbiór jest jeszcze możliwy)", () => {
    const input = { reservations: [booked()], teslaDrives: [drive("d1", "10:30", "11:30")] };
    expect(run({ ...input, asOf: at("2026-11-21", "12:00") })).toEqual([]);
    expect(run({ ...input, asOf: at("2026-11-21", "14:20") })).toEqual([]);
    expect(run({ ...input, asOf: at("2026-11-21", "14:31") })).toHaveLength(1);
  });

  it("bez alertu: rezerwacja z wydaniem (zwrócona) i anulowana", () => {
    const events = { teslaDrives: [drive("d1", "10:30", "11:30")] };
    expect(run({ reservations: [booked({ status: "returned" })], ...events })).toEqual([]);
    expect(run({ reservations: [booked({ status: "cancelled" })], ...events })).toEqual([]);
  });

  it("bez alertu: rezerwacja ustawiona po zdarzeniu go nie pokrywa (to przypadek R-06, nie R-10)", () => {
    expect(run({ reservations: [booked({ periodSetAt: at("2026-11-21", "10:45") })], teslaDrives: [drive("d1", "10:30", "11:30")] })).toEqual([]);
  });

  it("bez alertu: zdarzenie pokrywa też rezerwacja z wydaniem (tolerancja na styku rezerwacji)", () => {
    const next: ReservationFacts = {
      ...booked({ id: "r2", userId: EWA, createdBy: EWA, start: at("2026-11-21", "14:00"), end: at("2026-11-21", "16:00") }),
      status: "returned",
    };
    const usage: UsageFacts = {
      id: "u2",
      reservationId: "r2",
      vehicleId: TESLA,
      checkedOutAt: at("2026-11-21", "14:00"),
      checkedInAt: at("2026-11-21", "16:00"),
      checkedInBy: EWA,
      readings: [],
    };
    // 14:10 mieści się w tolerancji r1 (do 14:30) i w użyciu r2: zdarzenie należy do wydanego auta Ewy.
    expect(run({ reservations: [booked(), next], usages: [usage], teslaCharges: [charge("c1", "14:10")] })).toEqual([]);
  });

  it("dane zadania: wszystkie rezerwacje mają wydanie, R-10 nie tworzy alertu (golden bez zmian)", () => {
    expect(evaluate(TASK_INPUT, [eventWithoutCheckout])).toEqual([]);
  });

  it("rejestr: R-10 zarejestrowana", () => {
    expect(RULE_TITLES["R-10"]).toBe("Zdarzenie w rezerwacji bez wydania auta");
  });
});
