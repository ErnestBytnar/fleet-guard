import { describe, expect, it } from "vitest";
import { evaluate, ruleByCode } from "@/lib/rules/registry";
import { defaultParams } from "@/lib/rules/params";
import { diffDrafts, monthsBetween, parseWhatIfPeriod } from "@/lib/rules/what-if";
import { TASK_INPUT } from "../../golden/task-data";

const r = (code: string) => ruleByCode(code)!;
const run = (code: string, params: Record<string, number>) => evaluate(TASK_INPUT, [r(code)], { [code]: { version: 2, params } });

describe("podgląd „co jeśli” (D-052)", () => {
  it("progi aktywnej wersji: zero różnic", () => {
    for (const code of ["R-01", "R-03", "R-04", "R-05", "R-09"]) {
      const same = run(code, defaultParams(r(code).params));
      const diff = diffDrafts(evaluate(TASK_INPUT, [r(code)]), same);
      expect(diff.items, code).toEqual([]);
      expect(diff.currentCount, code).toBe(diff.proposedCount);
    }
  });

  it("wyższy próg przebiegu R-03: alert z danych zadania znika", () => {
    const diff = diffDrafts(evaluate(TASK_INPUT, [r("R-03")]), run("R-03", { min_transactions: 3, min_km: 5000, norm_factor: 1.5 }));
    expect(diff).toMatchObject({ currentCount: 1, proposedCount: 0, unchanged: 0 });
    expect(diff.items.map((i) => i.change)).toEqual(["removed"]);
  });

  it("niższa tolerancja R-05: ten sam alert, ale echo progu w opisie nie oznacza zmiany", () => {
    const diff = diffDrafts(evaluate(TASK_INPUT, [r("R-03")]), run("R-03", { min_transactions: 3, min_km: 500, norm_factor: 1.4 }));
    expect(diff).toMatchObject({ currentCount: 1, proposedCount: 1, unchanged: 1, items: [] });
  });

  it("R-01 z mniejszym zapasem baku: nadwyżka rośnie, alert oznaczony jako zmieniony", () => {
    const diff = diffDrafts(evaluate(TASK_INPUT, [r("R-01")]), run("R-01", { tank_margin_pct: 0, consumption_margin_l_100km: 1, min_excess_l: 5 }));
    expect(diff.items.map((i) => i.change)).toEqual(["changed"]);
    expect(Number(diff.items[0]!.proposed!.evidence.excess_l)).toBeGreaterThan(Number(diff.items[0]!.current!.evidence.excess_l));
  });

  it("okres: pełne miesiące, od 1 do 12, nie po bieżącym; domyślnie trzy ostatnie", () => {
    expect(parseWhatIfPeriod(undefined, undefined, "2026-12")).toEqual({ from: "2026-10", to: "2026-12" });
    expect(parseWhatIfPeriod("2026-01", "2026-12", "2026-12")).toEqual({ from: "2026-01", to: "2026-12" });
    expect(parseWhatIfPeriod("2025-12", "2026-12", "2026-12")).toBeNull(); // 13 miesięcy
    expect(parseWhatIfPeriod("2026-11", "2026-10", "2026-12")).toBeNull();
    expect(parseWhatIfPeriod("2026-11", "2027-01", "2026-12")).toBeNull();
    expect(parseWhatIfPeriod("2026-13", "2026-12", "2026-12")).toBeNull();
    expect(monthsBetween("2025-11", "2026-10")).toBe(12);
  });
});
