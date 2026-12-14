import { describe, expect, it } from "vitest";
import { RULES } from "@/lib/rules/registry";
import { odometerGap } from "@/lib/rules/r04-odometer-gap";
import type { RuleInput, UsageFacts } from "@/lib/rules/types";
import { facts } from "./facts";
import { localToInstant } from "@/lib/time";

// R-04 (analiza §4): luka licznika między kolejnymi użyciami auta > 5 km. Dane z treści zadania (Octavia, 8 rezerwacji
// z arkusza): jedna luka 330 km między zwrotem 06.11 18:00 a wydaniem 09.11 08:00.

const OCTAVIA = "10000000-0000-4000-8000-000000000001";
const TESLA = "10000000-0000-4000-8000-000000000004";

function at(date: string, time: string): Date {
  const r = localToInstant(date, time);
  if (!r.ok) throw new Error("zła data w teście");
  return r.instant;
}

// Wiersz arkusza → użycie z odczytem przy wydaniu i zwrocie.
function usage(n: number, vehicleId: string, date: string, from: string, to: string, kmStart: number, kmEnd: number): UsageFacts {
  const out = at(date, from);
  const back = at(date, to);
  return {
    id: `u${n}`,
    reservationId: `r${n}`,
    vehicleId,
    checkedOutAt: out,
    checkedInAt: back,
    checkedInBy: null,
    readings: [
      { id: `o${n}-start`, readAt: out, km: kmStart, voided: false },
      { id: `o${n}-end`, readAt: back, km: kmEnd, voided: false },
    ],
  };
}

const octaviaSheet: UsageFacts[] = [
  usage(1, OCTAVIA, "2026-11-02", "08:00", "12:30", 45000, 45170),
  usage(2, OCTAVIA, "2026-11-03", "08:00", "16:00", 45170, 45360),
  usage(3, OCTAVIA, "2026-11-05", "09:00", "11:00", 45360, 45395),
  usage(4, OCTAVIA, "2026-11-06", "12:00", "18:00", 45395, 45585),
  usage(5, OCTAVIA, "2026-11-09", "08:00", "13:00", 45915, 46085),
  usage(6, OCTAVIA, "2026-11-10", "08:00", "17:00", 46085, 46275),
  usage(7, OCTAVIA, "2026-11-12", "08:00", "16:00", 46275, 46445),
  usage(8, OCTAVIA, "2026-11-13", "10:00", "12:00", 46445, 46465),
];

// Tesla: wpis ręczny „przepisany” z poprzedniego wiersza (19.11: 12 760) nie tworzy luki w arkuszu.
const teslaSheet: UsageFacts[] = [
  usage(11, TESLA, "2026-11-16", "08:00", "15:00", 12400, 12590),
  usage(12, TESLA, "2026-11-17", "09:00", "17:00", 12590, 12760),
  usage(13, TESLA, "2026-11-19", "08:00", "12:00", 12760, 12790),
];

const input = (usages: UsageFacts[]): RuleInput =>
  facts({
    vehicles: [
      { id: OCTAVIA, name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice", tankCapacityL: 50, fuelNormL100km: 6.5 },
      { id: TESLA, name: "Tesla Model 3", plate: "RZ 7777E", kind: "ev", tankCapacityL: null, fuelNormL100km: null },
    ],
    usages,
  });

describe("R-04: luka licznika między użyciami", () => {
  it("dane z zadania: dokładnie jeden alert, 330 km między 06.11 18:00 a 09.11 08:00", () => {
    const alerts = odometerGap.run(input([...octaviaSheet, ...teslaSheet]));
    expect(alerts).toHaveLength(1);
    const [alert] = alerts;
    expect(alert).toMatchObject({
      ruleCode: "R-04",
      vehicleId: OCTAVIA,
      dedupeKey: "R-04:o4-end:o5-start",
      evidence: { gap_km: 330, previous_reading_id: "o4-end", next_reading_id: "o5-start", previous_usage_id: "u4", next_usage_id: "u5" },
    });
    expect(alert?.period.start).toEqual(at("2026-11-06", "18:00"));
    expect(alert?.period.end).toEqual(at("2026-11-09", "08:00"));
  });

  it("wyjaśnienie neutralne, z danymi źródłowymi (czas, licznik, ID odczytów), bez osób", () => {
    const [alert] = odometerGap.run(input(octaviaSheet));
    expect(alert?.explanation).toContain("330 km");
    expect(alert?.explanation).toContain("pt. 06.11.2026 18:00");
    expect(alert?.explanation).toContain("pon. 09.11.2026 08:00");
    expect(alert?.explanation).toContain("45 585");
    expect(alert?.explanation).toContain("45 915");
    expect(alert?.explanation).toContain("o4-end");
    expect(alert?.explanation).not.toMatch(/kradzie|oszust|winn|nadużyci|podejrzan/i);
  });

  it("próg: 5 km bez alertu, 6 km z alertem", () => {
    const base = usage(1, OCTAVIA, "2026-11-02", "08:00", "12:00", 1000, 1100);
    expect(odometerGap.run(input([base, usage(2, OCTAVIA, "2026-11-03", "08:00", "12:00", 1105, 1200)]))).toHaveLength(0);
    expect(odometerGap.run(input([base, usage(2, OCTAVIA, "2026-11-03", "08:00", "12:00", 1106, 1200)]))).toHaveLength(1);
  });

  it("Tesla bez alertu: jej licznik pochodzi z API (R-05, R-06), wpis ręczny to tylko deklaracja", () => {
    const gap = [usage(11, TESLA, "2026-11-16", "08:00", "15:00", 12400, 12590), usage(12, TESLA, "2026-11-19", "08:00", "12:00", 13088, 13118)];
    expect(odometerGap.run(input(gap))).toEqual([]);
  });

  it("odczyt unieważniony nie liczy się; zwrot bez odczytu końca nie daje alertu (brak danych to nie luka)", () => {
    const first = usage(1, OCTAVIA, "2026-11-02", "08:00", "12:00", 1000, 1100);
    const second = usage(2, OCTAVIA, "2026-11-03", "08:00", "12:00", 1500, 1600);
    second.readings[0]!.voided = true;
    expect(odometerGap.run(input([first, second]))).toEqual([]);

    const open = { ...usage(3, OCTAVIA, "2026-11-04", "08:00", "12:00", 1600, 1700), checkedInAt: null };
    open.readings = open.readings.slice(0, 1);
    expect(odometerGap.run(input([open, usage(4, OCTAVIA, "2026-11-05", "08:00", "12:00", 2000, 2100)]))).toEqual([]);
  });

  it("kolejność wejścia bez znaczenia; użycia sortowane po chwili wydania", () => {
    expect(odometerGap.run(input([...octaviaSheet].reverse()))).toHaveLength(1);
  });

  it("reguła zarejestrowana w rejestrze", () => {
    expect(RULES.map((r) => r.code)).toContain("R-04");
  });
});

describe("R-04: autor cudzej rezerwacji powiązany (D-036)", () => {
  it("rezerwację po luce utworzył admin dla innej osoby: obie osoby i admin w powiązanych", () => {
    const ADMIN = "20000000-0000-4000-8000-000000000009";
    const res = (n: number, userId: string, createdBy: string | null) => ({
      id: `r${n}`,
      vehicleId: OCTAVIA,
      userId,
      createdBy,
      start: at("2026-11-01", "08:00"),
      end: at("2026-11-01", "09:00"),
      periodSetAt: at("2026-10-01", "08:00"),
      status: "returned" as const,
    });
    const alerts = odometerGap.run({ ...input(octaviaSheet), reservations: [res(4, "tomasz", null), res(5, "anna", ADMIN)] });
    expect(alerts[0]?.people.map((p) => p.userId)).toEqual(["tomasz", "anna", ADMIN]);
  });
});
