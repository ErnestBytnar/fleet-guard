import { describe, expect, it } from "vitest";
import { lateReturn } from "@/lib/rules/r09-late-return";
import { evaluate } from "@/lib/rules/registry";
import type { ReservationFacts, UsageFacts } from "@/lib/rules/types";
import { localToInstant } from "@/lib/time";
import { facts } from "./facts";

// R-09 (D-034, przegląd F5–F6 W-1): zwrot auta w systemie ponad 30 min po końcu rezerwacji, auto bez zwrotu ponad
// 30 min po końcu albo zwrot wpisany przez inną osobę niż ta z rezerwacji (np. admin za kogoś).

const TESLA = "10000000-0000-4000-8000-000000000004";
const OCTAVIA = "10000000-0000-4000-8000-000000000001";
const JAN = "20000000-0000-4000-8000-000000000001";
const ADMIN = "20000000-0000-4000-8000-000000000009";

function at(date: string, time: string): Date {
  const r = localToInstant(date, time);
  if (!r.ok) throw new Error("zła data w teście");
  return r.instant;
}

const vehicles = [
  { id: TESLA, name: "Tesla Model 3", plate: "RZ 9999E", kind: "ev" as const, tankCapacityL: null, fuelNormL100km: null },
  { id: OCTAVIA, name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice" as const, tankCapacityL: 50, fuelNormL100km: 6.5 },
];

// Piątek 20.11 16:00–18:00, Tesla, Jan.
const reservation = (extra: Partial<ReservationFacts> = {}): ReservationFacts => ({
  id: "r1",
  vehicleId: TESLA,
  userId: JAN,
  start: at("2026-11-20", "16:00"),
  end: at("2026-11-20", "18:00"),
  periodSetAt: at("2026-11-19", "12:00"),
  status: "returned",
  ...extra,
});

const usage = (checkedInAt: Date | null, checkedInBy: string | null = checkedInAt ? JAN : null): UsageFacts => ({
  id: "u1",
  reservationId: "r1",
  vehicleId: TESLA,
  checkedOutAt: at("2026-11-20", "16:00"),
  checkedInAt,
  checkedInBy,
  readings: [],
});

const drive = (id: string, date: string, from: string, to: string, km = 150) => ({
  id,
  vehicleId: TESLA,
  startedAt: at(date, from),
  endedAt: at(date, to),
  distanceKm: km,
  odometerStartKm: null,
  odometerEndKm: null,
});
const charge = (id: string, date: string, time: string) => ({
  id,
  vehicleId: TESLA,
  startedAt: at(date, time),
  endedAt: at(date, time),
  energyKwh: 40,
  costPln: 100,
  chargerType: "supercharger" as const,
});

const run = (r: ReservationFacts, u: UsageFacts, extra: Parameters<typeof facts>[0] = {}, asOf = at("2026-11-25", "12:00")) =>
  lateReturn.run(facts({ vehicles, reservations: [r], usages: [u], asOf, ...extra }));

describe("R-09: zwrot po czasie", () => {
  it("zwrot w poniedziałek 08:00 po rezerwacji do piątku 18:00: alert z przejazdem i ładowaniem z weekendu", () => {
    const alerts = run(reservation(), usage(at("2026-11-23", "08:00")), {
      teslaDrives: [drive("d-pt", "2026-11-20", "16:30", "17:30"), drive("d-sob", "2026-11-21", "10:00", "13:00", 300)],
      teslaCharges: [charge("c-sob", "2026-11-21", "13:30")],
    });
    expect(alerts).toHaveLength(1);
    const a = alerts[0]!;
    expect(a.ruleCode).toBe("R-09");
    expect(a.dedupeKey).toBe("R-09:u1");
    expect(a.period).toEqual({ start: at("2026-11-20", "18:00"), end: at("2026-11-23", "08:00") });
    expect(a.evidence).toMatchObject({
      usage_ids: ["u1"],
      reservation_ids: ["r1"],
      drive_ids: ["d-sob"],
      charge_ids: ["c-sob"],
      transaction_ids: [],
      minutes_late: 62 * 60,
      returned_by_other: false,
      not_returned: false,
    });
    expect(a.explanation).toContain("2 d 14 h");
    expect(a.explanation).toContain("d-sob");
    expect(a.explanation).toContain("c-sob");
    expect(a.explanation).not.toContain("d-pt");
    expect(a.people).toEqual([{ userId: JAN, basis: "rezerwacja z autem zwróconym po czasie" }]);
  });

  it("auto bez zwrotu ponad 30 min po końcu: osobny alert na chwilę sprawdzenia", () => {
    const alerts = run(reservation({ status: "in_use" }), usage(null), {}, at("2026-11-20", "21:00"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.dedupeKey).toBe("R-09:u1:bez-zwrotu");
    expect(alerts[0]!.period).toEqual({ start: at("2026-11-20", "18:00"), end: at("2026-11-20", "21:00") });
    expect(alerts[0]!.evidence).toMatchObject({ not_returned: true, minutes_late: 180 });
    expect(alerts[0]!.people).toEqual([{ userId: JAN, basis: "rezerwacja z autem bez zwrotu po czasie" }]);
  });

  it("zwrot wpisany przez admina, nawet o czasie: alert, admin też powiązany (nie zamknie go sam)", () => {
    const alerts = run(reservation(), usage(at("2026-11-20", "18:10"), ADMIN));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.evidence).toMatchObject({ returned_by_other: true, minutes_late: 10 });
    expect(alerts[0]!.people.map((p) => p.userId).sort()).toEqual([JAN, ADMIN].sort());
    expect(alerts[0]!.explanation).toContain("inna osoba niż ta z rezerwacji");
  });

  it("bez alertu: zwrot do 30 min po końcu, zwrot wcześniejszy, auto w użyciu przed końcem okresu", () => {
    expect(run(reservation(), usage(at("2026-11-20", "18:30")))).toEqual([]);
    expect(run(reservation(), usage(at("2026-11-20", "17:00")))).toEqual([]);
    expect(run(reservation({ status: "in_use" }), usage(null), {}, at("2026-11-20", "18:29"))).toEqual([]);
    expect(run(reservation({ status: "in_use" }), usage(null), {}, at("2026-11-20", "17:00"))).toEqual([]);
  });

  it("zdarzenia innego auta i sprzed końca rezerwacji nie trafiają do alertu", () => {
    const [a] = run(reservation(), usage(at("2026-11-21", "08:00")), {
      fuelTransactions: [
        { id: "t-octavia", vehicleId: OCTAVIA, cardLast4: "4417", occurredAt: at("2026-11-20", "20:00"), station: "Orlen", liters: 40, amountPln: 240 },
      ],
      teslaDrives: [drive("d-przed", "2026-11-20", "16:30", "17:30")],
    });
    expect(a!.evidence).toMatchObject({ transaction_ids: [], drive_ids: [], charge_ids: [] });
    expect(a!.explanation).toContain("nie ma tankowań, przejazdów ani ładowań");
  });

  it("tekst neutralny: bez słów oskarżających", () => {
    const [a] = run(reservation(), usage(at("2026-11-23", "08:00"), ADMIN));
    expect(a!.explanation).not.toMatch(/nadużyc|winn|kradzie|oszust|prywatn/i);
  });

  it("W-1: niezwrócona Tesla i weekendowy przejazd z Superchargerem: R-09 wskazuje oba (R-06, R-07 milczą, bo auto wydane)", () => {
    const all = evaluate(
      facts({
        vehicles,
        reservations: [reservation({ status: "in_use" })],
        usages: [usage(null)],
        teslaDrives: [drive("d-sob", "2026-11-21", "10:00", "13:00", 300)],
        teslaCharges: [charge("c-sob", "2026-11-21", "13:30")],
        asOf: at("2026-11-23", "08:00"),
      }),
    );
    expect(all.map((a) => a.ruleCode)).toEqual(["R-09"]);
    expect(all[0]!.evidence).toMatchObject({ drive_ids: ["d-sob"], charge_ids: ["c-sob"] });
  });
});

describe("R-09: autor cudzej rezerwacji powiązany (D-036)", () => {
  it("rezerwację Jana utworzył admin: admin w osobach powiązanych", () => {
    const alerts = run(reservation({ createdBy: ADMIN }), usage(at("2026-11-23", "08:00")));
    expect(alerts[0]?.people).toContainEqual({ userId: ADMIN, basis: "rezerwację utworzyła inna osoba" });
  });
});
