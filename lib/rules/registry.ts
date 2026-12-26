import { tankBalance } from "./r01-tank-balance";
import { fuelOutsideReservation } from "./r02-fuel-outside-reservation";
import { periodConsumption } from "./r03-period-consumption";
import { odometerGap } from "./r04-odometer-gap";
import { teslaManualOdometer } from "./r05-tesla-manual-odometer";
import { teslaDriveOutsideReservation } from "./r06-tesla-drive-outside-reservation";
import { chargeOutsideCompany } from "./r07-charge-outside-company";
import { cardVehicleMismatch } from "./r08-card-vehicle-mismatch";
import { lateReturn } from "./r09-late-return";
import { eventWithoutCheckout } from "./r10-event-without-checkout";
import { attachUsage } from "./coverage";
import { defaultParams, type RuleVersions } from "./params";
import type { Rule, RuleInput, VersionedDraft } from "./types";

// Rejestr reguł wykrywania (D-007, analiza §4). Nowa reguła: jeden plik w lib/rules (czysta funkcja), wpis tutaj
// i test pozytywny i negatywny (.claude/rules/app.md, skill /nowa-regula); jeśli łapie coś w danych zadania,
// także oczekiwania testu golden.
export const RULES: readonly Rule[] = [
  tankBalance,
  fuelOutsideReservation,
  periodConsumption,
  odometerGap,
  teslaManualOdometer,
  teslaDriveOutsideReservation,
  chargeOutsideCompany,
  cardVehicleMismatch,
  lateReturn,
  eventWithoutCheckout,
];

export const RULE_TITLES: Readonly<Record<string, string>> = Object.fromEntries(RULES.map((r) => [r.code, r.title]));

export const ruleByCode = (code: string): Rule | undefined => RULES.find((r) => r.code === code);

// Wszystkie reguły na jednych faktach, w stałej kolejności (reguła, początek okresu, klucz). Rezerwacje dostają
// rzeczywisty przedział użycia, żeby pokrycie uwzględniało spóźniony zwrot (coverage.ts). Każda reguła liczy z progami
// swojej aktywnej wersji (D-051); bez wersji w `versions` = wersja 1 z progami domyślnymi (test golden).
export function evaluate(input: RuleInput, rules: readonly Rule[] = RULES, versions: RuleVersions = {}): VersionedDraft[] {
  const facts = { ...input, reservations: attachUsage(input.reservations, input.usages) };
  return rules
    .flatMap((rule) => {
      const active = versions[rule.code] ?? { version: 1, params: defaultParams(rule.params) };
      return rule.run(facts, active.params).map((draft) => ({ ...draft, ruleVersion: active.version }));
    })
    .sort(
      (a, b) =>
        a.ruleCode.localeCompare(b.ruleCode) || a.period.start.getTime() - b.period.start.getTime() || a.dedupeKey.localeCompare(b.dedupeKey),
    );
}
