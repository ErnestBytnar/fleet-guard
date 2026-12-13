import { describe, expect, it } from "vitest";
import { MIN_EXCESS_L, tankBalance } from "@/lib/rules/r01-tank-balance";
import { FUEL_TRANSACTIONS, OCTAVIA, TASK_INPUT, TESLA } from "../../golden/task-data";

describe("R-01 bilans baku", () => {
  it("pozytywny: dane zadania → jeden alert dla Octavii w listopadzie", () => {
    const alerts = tankBalance.run(TASK_INPUT);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.vehicleId).toBe(OCTAVIA);
    expect(alerts[0]!.dedupeKey).toBe(`R-01:${OCTAVIA}:2026-11:${FUEL_TRANSACTIONS[4]!.id}`);
  });

  it("negatywny: bez dwóch tankowań poza rezerwacją (52 l i 48 l) nadwyżka znika", () => {
    const input = { ...TASK_INPUT, fuelTransactions: FUEL_TRANSACTIONS.filter((_, i) => i !== 1 && i !== 4) };
    expect(tankBalance.run(input)).toEqual([]);
  });

  it("negatywny: nadwyżka poniżej progu 5 l nie tworzy alertu", () => {
    const one = (liters: number) => ({ ...TASK_INPUT, fuelTransactions: [{ ...FUEL_TRANSACTIONS[0]!, liters }] });
    expect(tankBalance.run(one(55 + MIN_EXCESS_L - 0.01))).toEqual([]);
    expect(tankBalance.run(one(55 + MIN_EXCESS_L))).toHaveLength(1);
  });

  it("negatywny: auto bez baku (Tesla) i auto bez pojemności w danych są pomijane", () => {
    const onTesla = FUEL_TRANSACTIONS.map((t) => ({ ...t, vehicleId: TESLA }));
    expect(tankBalance.run({ ...TASK_INPUT, fuelTransactions: onTesla })).toEqual([]);
    const noCapacity = TASK_INPUT.vehicles.map((v) => ({ ...v, tankCapacityL: null }));
    expect(tankBalance.run({ ...TASK_INPUT, vehicles: noCapacity })).toEqual([]);
  });

  it("odczyt unieważniony nie ogranicza licznika", () => {
    const usages = TASK_INPUT.usages.map((u) => ({ ...u, readings: u.readings.map((r) => ({ ...r, voided: true })) }));
    expect(tankBalance.run({ ...TASK_INPUT, usages })).toEqual([]);
  });
});
