import { describe, expect, it } from "vitest";
import { evaluate, RULE_TITLES, RULES } from "@/lib/rules/registry";
import { facts } from "./facts";

describe("rejestr reguł", () => {
  it("R-01…R-09, kody unikalne i w formacie bazy", () => {
    const codes = RULES.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^R-[0-9]{2}$/);
    expect(RULE_TITLES["R-04"]).toBe("Luka licznika między użyciami");
  });

  it("puste fakty: brak alertów", () => {
    expect(evaluate(facts({}))).toEqual([]);
  });
});
