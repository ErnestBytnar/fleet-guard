import { describe, expect, it } from "vitest";
import { cardVehicleMismatch } from "@/lib/rules/r08-card-vehicle-mismatch";
import { COROLLA, FUEL_TRANSACTIONS, OCTAVIA, TASK_INPUT, TOMASZ } from "../../golden/task-data";

const run = (patch = {}) => cardVehicleMismatch.run({ ...TASK_INPUT, ...patch });

describe("R-08 karta niezgodna z autem", () => {
  it("negatywny: dane zadania (karta …4417 należy do Octavii)", () => {
    expect(run()).toEqual([]);
  });

  it("pozytywny: karta nieznana", () => {
    const alerts = run({ fuelTransactions: [{ ...FUEL_TRANSACTIONS[0]!, cardLast4: "9999" }] });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.explanation).toContain("nie jest przypisana do żadnego auta");
    expect(alerts[0]!.people).toEqual([{ userId: TOMASZ, basis: "rezerwacja obejmująca transakcję" }]);
  });

  it("pozytywny: karta innego auta i karta wyłączona", () => {
    const cards = [...TASK_INPUT.cards, { vehicleId: COROLLA, last4: "5555", active: true }];
    const other = run({ cards, fuelTransactions: [{ ...FUEL_TRANSACTIONS[0]!, cardLast4: "5555" }] });
    expect(other[0]!.explanation).toContain("Toyota Corolla (RZ 2345B)");
    const inactive = run({ cards: [{ vehicleId: OCTAVIA, last4: "4417", active: false }], fuelTransactions: [FUEL_TRANSACTIONS[0]!] });
    expect(inactive[0]!.explanation).toContain("wyłączoną");
  });
});
