import { describe, expect, it } from "vitest";
import { evaluate, RULES } from "@/lib/rules/registry";
import type { AlertDraft } from "@/lib/rules/types";
import { at, id, OCTAVIA, TASK_INPUT, TESLA } from "./task-data";

// Test golden (D-008): dane z tabel zadania → dokładnie alerty z analizy §4. Zmiana reguły, progu albo danych,
// która zmienia ten wynik, wymaga decyzji i zmiany analizy, a nie tylko tego pliku.

const alerts = evaluate(TASK_INPUT);
const byRule = (code: string) => alerts.filter((a) => a.ruleCode === code);
const ids = (a: AlertDraft, key: string) => a.evidence[key] as string[];
const tx = (n: number) => id(6, n);
const drive = (n: number) => id(7, n);

describe("test golden: dane z zadania → alerty z analizy §4", () => {
  it("dokładnie 9 alertów: R-01, R-02 ×2, R-03, R-04, R-05, R-06 ×2, R-07; brak R-08, R-09 (zwroty o czasie) i R-10 (każda rezerwacja ma wydanie)", () => {
    expect(alerts.map((a) => a.ruleCode)).toEqual(["R-01", "R-02", "R-02", "R-03", "R-04", "R-05", "R-06", "R-06", "R-07"]);
    expect(RULES.map((r) => r.code)).toEqual(["R-01", "R-02", "R-03", "R-04", "R-05", "R-06", "R-07", "R-08", "R-09", "R-10"]);
  });

  it("wszystkie alerty z wersji 1 reguł (progi z analizy, D-051)", () => {
    expect(alerts.map((a) => a.ruleVersion)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("R-01: Octavia 03–13.11 co najmniej 61,9 l (ok. 377 zł); najkrótsze okno 12–13.11 co najmniej 19,8 l", () => {
    const [a] = byRule("R-01");
    expect(a!.vehicleId).toBe(OCTAVIA);
    expect(a!.period).toEqual({ start: at("2026-11-03", "08:10"), end: at("2026-11-13", "21:10") });
    expect(a!.evidence).toMatchObject({
      excess_l: 61.875,
      excess_pln: 377.44,
      max_km: 1295,
      tank_l: 55,
      consumption_l_100km: 7.5,
      window_start: at("2026-11-12", "15:30").toISOString(),
      window_end: at("2026-11-13", "21:10").toISOString(),
      window_excess_l: 19.75,
    });
    expect(ids(a!, "transaction_ids")).toEqual([1, 2, 3, 4, 5].map(tx));
    expect(a!.explanation).toContain("Co najmniej 61,9 l (ok. 377 zł)");
    expect(a!.explanation).toContain("czw. 12.11.2026 15:30 – pt. 13.11.2026 21:10, co najmniej 19,8 l");
  });

  it("R-02: 07.11 10:15 (Shell, Kraków) i 13.11 21:10; bez alertu 10.11 07:50, 03.11 08:10, 12.11 15:30", () => {
    expect(byRule("R-02").map((a) => ids(a, "transaction_ids"))).toEqual([[tx(2)], [tx(5)]]);
    expect(byRule("R-02").map((a) => a.period.start)).toEqual([at("2026-11-07", "10:15"), at("2026-11-13", "21:10")]);
  });

  it("R-03: 176 l / 1295 km = 13,6 l/100 km przy progu 9,75", () => {
    const [a] = byRule("R-03");
    expect(a!.evidence).toMatchObject({ liters_after_first: 176, max_km: 1295, consumption_l_100km: 13.59, threshold_l_100km: 9.75 });
    expect(a!.explanation).toContain("13,6 l/100 km");
  });

  it("R-04: Octavia 06.11 18:00 → 09.11 08:00, 330 km", () => {
    const [a] = byRule("R-04");
    expect(a!.period).toEqual({ start: at("2026-11-06", "18:00"), end: at("2026-11-09", "08:00") });
    expect(a!.evidence).toMatchObject({ gap_km: 330, previous_km: 45585, next_km: 45915 });
  });

  it("R-05: 19.11 wpis 12 760 przy liczniku auta 13 088; bez alertu 17.11 (różnica 1 km) i 16.11", () => {
    const [a] = byRule("R-05");
    expect(a!.vehicleId).toBe(TESLA);
    expect(ids(a!, "usage_ids")).toEqual([id(4, 13)]);
    expect(a!.evidence.readings).toContainEqual(expect.objectContaining({ manual_km: 12760, api_km_min: 13088, diff_km: 328 }));
  });

  it("R-06: przejazdy 17.11 20:30 (162 km) i 18.11 07:20 (165 km), każdy osobno", () => {
    expect(byRule("R-06").map((a) => ids(a, "drive_ids"))).toEqual([[drive(5)], [drive(6)]]);
    expect(byRule("R-06").map((a) => a.evidence.distance_km)).toEqual([162, 165]);
  });

  it("R-07: Supercharger 17.11 22:20; ładowarka firmowa 16.11 15:10 bez alertu", () => {
    expect(byRule("R-07").map((a) => ids(a, "charge_ids"))).toEqual([[id(8, 2)]]);
  });

  it("teksty neutralne: bez słów oskarżających, z identyfikatorami danych źródłowych", () => {
    for (const a of alerts) {
      expect(a.explanation).not.toMatch(/kradzie|oszust|winn|nadużyci|podejrzan|sprawc/i);
      expect(a.explanation).toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    }
  });

  it("klucze deduplikacji unikalne i stałe przy ponownym uruchomieniu", () => {
    const keys = alerts.map((a) => a.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(evaluate(TASK_INPUT).map((a) => a.dedupeKey)).toEqual(keys);
  });

  it("osoby powiązane: każdy alert ma co najmniej jedną, podstawa w limicie bazy", () => {
    for (const a of alerts) {
      expect(a.people.length).toBeGreaterThan(0);
      for (const p of a.people) expect(p.basis.length).toBeLessThanOrEqual(200);
    }
  });
});
