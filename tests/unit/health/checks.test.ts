import { describe, expect, it } from "vitest";
import { healthChecks, type HealthInput } from "@/lib/health/checks";

const now = new Date("2026-12-26T10:00:00Z");
const h = (hours: number) => new Date(now.getTime() - hours * 3600_000);
const base: HealthInput = {
  now,
  lastImport: { at: h(24 * 3), fileName: "listopad.csv", inserted: 40, rejected: 1 },
  tessieEnabled: true,
  lastSync: { at: h(5), status: "ok", trigger: "cron", errorCode: null },
  lastCron: { at: h(5), ok: true },
  lastRuleRun: { at: h(5), ok: true, trigger: "cron", inserted: 2, errorCode: null },
  missingImports: { month: "2026-11", vehicles: [] },
};
const status = (input: HealthInput) => Object.fromEntries(healthChecks(input, (d) => d.toISOString()).map((c) => [c.key, c.status]));

describe("zdrowie danych (D-059)", () => {
  it("wszystko świeże: ok", () => {
    expect(status(base)).toEqual({ import: "ok", missing: "ok", tessie: "ok", cron: "ok", rules: "ok" });
  });

  it("stare albo nieudane: uwaga i problem", () => {
    expect(
      status({
        ...base,
        lastImport: { ...base.lastImport!, at: h(24 * 40) },
        lastSync: { at: h(2), status: "failed", trigger: "manual", errorCode: "timeout" },
        lastCron: { at: h(30), ok: true },
        lastRuleRun: { ...base.lastRuleRun!, ok: false, errorCode: "PGRST301" },
        missingImports: { month: "2026-11", vehicles: ["Skoda Fabia RZ 1"] },
      }),
    ).toEqual({ import: "warn", missing: "warn", tessie: "problem", cron: "problem", rules: "problem" });
  });

  it("Tessie wyłączona: synchronizacja i cron wyłączone, nie problem", () => {
    expect(status({ ...base, tessieEnabled: false, lastSync: null, lastCron: null })).toMatchObject({ tessie: "off", cron: "off" });
    expect(status({ ...base, lastImport: null, lastRuleRun: null })).toMatchObject({ import: "warn", rules: "warn" });
  });
});
