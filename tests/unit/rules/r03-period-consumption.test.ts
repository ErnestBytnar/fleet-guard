import { describe, expect, it } from "vitest";
import { periodConsumption } from "@/lib/rules/r03-period-consumption";
import { FUEL_TRANSACTIONS, TASK_INPUT } from "../../golden/task-data";

const run = (patch = {}) => periodConsumption.run({ ...TASK_INPUT, ...patch });

describe("R-03 spalanie okresowe", () => {
  it("pozytywny: dane zadania → 13,6 l/100 km przy progu 9,75", () => {
    const alerts = run();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.evidence.consumption_l_100km).toBe(13.59);
  });

  it("negatywny: mniej niż 3 transakcje", () => {
    expect(run({ fuelTransactions: FUEL_TRANSACTIONS.slice(0, 2) })).toEqual([]);
  });

  it("negatywny: mniej niż 500 km według rejestru", () => {
    // Trzy pierwsze tankowania (03.11 → 10.11) przy przebiegach z rejestru podzielonych przez 4: ok. 230 km.
    const usages = TASK_INPUT.usages.map((u) => ({ ...u, readings: u.readings.map((r) => ({ ...r, km: 45000 + (r.km - 45000) / 4 })) }));
    expect(run({ usages, fuelTransactions: FUEL_TRANSACTIONS.slice(0, 3) })).toEqual([]);
  });

  it("negatywny: spalanie w normie", () => {
    const small = FUEL_TRANSACTIONS.map((t) => ({ ...t, liters: 20 }));
    expect(run({ fuelTransactions: small })).toEqual([]);
  });
});
