import { describe, expect, it } from "vitest";
import { fuelOutsideReservation } from "@/lib/rules/r02-fuel-outside-reservation";
import { ANNA, at, FUEL_TRANSACTIONS, RESERVATIONS, TASK_INPUT, TOMASZ } from "../../golden/task-data";

const run = (patch = {}) => fuelOutsideReservation.run({ ...TASK_INPUT, ...patch });

describe("R-02 tankowanie poza rezerwacją", () => {
  it("pozytywny: 07.11 10:15 i 13.11 21:10, osoby przed i po zdarzeniu jako powiązane", () => {
    const alerts = run();
    expect(alerts.map((a) => a.dedupeKey)).toEqual([`R-02:${FUEL_TRANSACTIONS[1]!.id}`, `R-02:${FUEL_TRANSACTIONS[4]!.id}`]);
    expect(alerts[0]!.people.map((p) => p.userId)).toEqual([TOMASZ, ANNA]);
    expect(alerts[0]!.explanation).toContain("Shell, Kraków");
  });

  it("negatywny: 10.11 07:50 (10 min przed rezerwacją) i transakcje w trakcie rezerwacji bez alertu", () => {
    expect(run({ fuelTransactions: [FUEL_TRANSACTIONS[0], FUEL_TRANSACTIONS[2], FUEL_TRANSACTIONS[3]] })).toEqual([]);
  });

  it("rezerwacja ustawiona po transakcji jej nie pokrywa (D-032)", () => {
    const tx = { ...FUEL_TRANSACTIONS[1]!, occurredAt: at("2026-11-06", "13:00") };
    const lateSet = RESERVATIONS.map((r) => (r.id === RESERVATIONS[3]!.id ? { ...r, periodSetAt: at("2026-11-06", "13:05") } : r));
    expect(run({ fuelTransactions: [tx] })).toEqual([]);
    expect(run({ fuelTransactions: [tx], reservations: lateSet })).toHaveLength(1);
  });

  it("rezerwacja anulowana nie pokrywa", () => {
    const tx = FUEL_TRANSACTIONS[0]!;
    const cancelled = RESERVATIONS.map((r) => (r.id === RESERVATIONS[1]!.id ? { ...r, status: "cancelled" as const } : r));
    expect(run({ fuelTransactions: [tx], reservations: cancelled })).toHaveLength(1);
  });
});
