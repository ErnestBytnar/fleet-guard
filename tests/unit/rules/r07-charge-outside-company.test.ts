import { describe, expect, it } from "vitest";
import { chargeOutsideCompany } from "@/lib/rules/r07-charge-outside-company";
import { at, TASK_INPUT, TESLA_CHARGES } from "../../golden/task-data";

const run = (patch = {}) => chargeOutsideCompany.run({ ...TASK_INPUT, ...patch });

describe("R-07 ładowanie poza firmą bez rezerwacji", () => {
  it("pozytywny: Supercharger 17.11 22:20", () => {
    const alerts = run();
    expect(alerts.map((a) => a.dedupeKey)).toEqual([`R-07:${TESLA_CHARGES[1]!.id}`]);
    expect(alerts[0]!.explanation).toContain("Supercharger");
  });

  it("negatywny: ładowarka firmowa nigdy, nawet daleko od rezerwacji", () => {
    const company = { ...TESLA_CHARGES[0]!, startedAt: at("2026-11-21", "03:00") };
    expect(run({ teslaCharges: [company] })).toEqual([]);
  });

  it("negatywny: inna ładowarka w trakcie rezerwacji", () => {
    const during = { ...TESLA_CHARGES[1]!, chargerType: "other" as const, startedAt: at("2026-11-17", "12:00") };
    expect(run({ teslaCharges: [during] })).toEqual([]);
  });
});
