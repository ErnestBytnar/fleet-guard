import type { RuleInput } from "@/lib/rules/types";

// Puste fakty z nadpisaniem wybranych list: test reguły podaje tylko to, czego reguła używa.
export function facts(partial: Partial<RuleInput>): RuleInput {
  return {
    asOf: new Date("2026-12-01T00:00:00Z"),
    vehicles: [],
    cards: [],
    reservations: [],
    usages: [],
    apiReadings: [],
    fuelTransactions: [],
    teslaDrives: [],
    teslaCharges: [],
    ...partial,
  };
}
