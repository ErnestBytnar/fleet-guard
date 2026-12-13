import type { RuleInput } from "@/lib/rules/types";

// Puste fakty z nadpisaniem wybranych list: test reguły podaje tylko to, czego reguła używa.
export function facts(partial: Partial<RuleInput>): RuleInput {
  return {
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
