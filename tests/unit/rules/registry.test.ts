import { describe, expect, it } from "vitest";
import { defaultParams, parseRuleParams } from "@/lib/rules/params";
import { evaluate, ruleByCode, RULE_TITLES, RULES } from "@/lib/rules/registry";
import { TASK_INPUT } from "../../golden/task-data";
import { facts } from "./facts";

describe("rejestr reguł", () => {
  it("R-01…R-10, kody unikalne i w formacie bazy", () => {
    const codes = RULES.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^R-[0-9]{2}$/);
    expect(RULE_TITLES["R-04"]).toBe("Luka licznika między użyciami");
  });

  it("puste fakty: brak alertów", () => {
    expect(evaluate(facts({}))).toEqual([]);
  });
});

describe("parametry i wersje reguł (D-051)", () => {
  it("każda reguła opisuje swoje progi; wartości domyślne w zakresie", () => {
    for (const rule of RULES) {
      const keys = rule.params.map((p) => p.key);
      expect(new Set(keys).size, rule.code).toBe(keys.length);
      for (const p of rule.params) {
        expect(p.default, `${rule.code}.${p.key}`).toBeGreaterThanOrEqual(p.min);
        expect(p.default, `${rule.code}.${p.key}`).toBeLessThanOrEqual(p.max);
      }
    }
    expect(defaultParams(ruleByCode("R-03")!.params)).toEqual({ min_transactions: 3, min_km: 500, norm_factor: 1.5 });
  });

  it("parseRuleParams: dokładnie znane klucze, liczby w zakresie, całkowite tam, gdzie trzeba", () => {
    const specs = ruleByCode("R-03")!.params;
    expect(parseRuleParams(specs, { min_transactions: 4, min_km: 400, norm_factor: 1.3 })).toEqual({ min_transactions: 4, min_km: 400, norm_factor: 1.3 });
    expect(parseRuleParams(specs, { min_transactions: 4, min_km: 400 })).toBeNull();
    expect(parseRuleParams(specs, { min_transactions: 4, min_km: 400, norm_factor: 1.3, inny: 1 })).toBeNull();
    expect(parseRuleParams(specs, { min_transactions: 3.5, min_km: 400, norm_factor: 1.3 })).toBeNull();
    expect(parseRuleParams(specs, { min_transactions: 3, min_km: -1, norm_factor: 1.3 })).toBeNull();
    expect(parseRuleParams(specs, { min_transactions: 3, min_km: "500", norm_factor: 1.3 })).toBeNull();
    expect(parseRuleParams(ruleByCode("R-02")!.params, {})).toEqual({});
  });

  it("evaluate: wersja reguły w szkicu (domyślnie 1), progi z wersji zmieniają wynik", () => {
    expect(evaluate(TASK_INPUT).every((a) => a.ruleVersion === 1)).toBe(true);
    const strict = { "R-03": { version: 2, params: { min_transactions: 3, min_km: 5000, norm_factor: 1.5 } } };
    expect(evaluate(TASK_INPUT, RULES, strict).filter((a) => a.ruleCode === "R-03")).toEqual([]);
    const loose = { "R-03": { version: 3, params: { min_transactions: 3, min_km: 500, norm_factor: 1.2 } } };
    const r03 = evaluate(TASK_INPUT, RULES, loose).filter((a) => a.ruleCode === "R-03");
    expect(r03.map((a) => a.ruleVersion)).toEqual([3]);
    expect(r03[0]!.explanation).toContain("1,2 × norma");
  });
});
