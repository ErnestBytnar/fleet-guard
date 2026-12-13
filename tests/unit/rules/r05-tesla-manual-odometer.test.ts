import { describe, expect, it } from "vitest";
import { teslaManualOdometer } from "@/lib/rules/r05-tesla-manual-odometer";
import { ANNA, at, id, TASK_INPUT, TESLA } from "../../golden/task-data";

const run = (patch = {}) => teslaManualOdometer.run({ ...TASK_INPUT, ...patch });

describe("R-05 licznik ręczny ≠ licznik Tesli", () => {
  it("pozytywny: 19.11, jeden alert na użycie z oboma odczytami", () => {
    const alerts = run();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.dedupeKey).toBe(`R-05:${id(4, 13)}`);
    expect(alerts[0]!.people).toEqual([{ userId: ANNA, basis: "wpis licznika przy rezerwacji" }]);
    expect(alerts[0]!.explanation).toContain("12 760 km");
    expect(alerts[0]!.explanation).toContain("13 088 km");
  });

  it("negatywny: 17.11 zwrot 12 760 przy 12 761 (1 km) i 16.11 zgodne", () => {
    expect(run({ usages: TASK_INPUT.usages.filter((u) => u.id !== id(4, 13)) })).toEqual([]);
  });

  it("próg 2 km: 2 km bez alertu, 3 km z alertem", () => {
    const with17 = (km: number) =>
      TASK_INPUT.usages
        .filter((u) => u.id === id(4, 12))
        .map((u) => ({ ...u, readings: u.readings.map((r, i) => (i === 1 ? { ...r, km } : r)) }));
    expect(run({ usages: with17(12759) })).toEqual([]);
    expect(run({ usages: with17(12758) })).toHaveLength(1);
  });

  it("odczyt z API też jest źródłem licznika auta; bez danych z auta brak alertu", () => {
    const apiReadings = [{ id: "api-1", vehicleId: TESLA, readAt: at("2026-11-19", "07:59"), km: 12761 }];
    expect(run({ teslaDrives: [], apiReadings: [] })).toEqual([]);
    const alerts = run({ teslaDrives: [], apiReadings, usages: TASK_INPUT.usages.filter((u) => u.id === id(4, 13)) });
    // 12 760 przy 12 761: zgodne; 12 790 przy 12 761 (ostatni znany): 29 km różnicy.
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.evidence.reading_ids).toEqual([id(5, 132)]);
  });
});
