import { describe, expect, it } from "vitest";
import { excessLiters, maxAbsorbedLiters, monthlyWindows } from "@/lib/rules/fuel";
import { kmRangeAt } from "@/lib/rules/odometer";
import { at, FUEL_TRANSACTIONS, OCTAVIA } from "../../golden/task-data";

// Bilans baku zachłannie (D-019): wartości zgodne z programem liniowym z scripts/analysis/fuel_bounds.py.
const perKm = 0.075;
// Zakresy licznika Octavii przy 5 transakcjach z zadania (rejestr użyć).
const A = [
  { liters: 38, lo: 45170, hi: 45170 },
  { liters: 52, lo: 45585, hi: 45915 },
  { liters: 35, lo: 46085, hi: 46085 },
  { liters: 41, lo: 46275, hi: 46445 },
  { liters: 48, lo: 46465, hi: 46465 },
];

describe("bilans baku", () => {
  it("scenariusz A z analizy: 61,875 l poza bakiem; scenariusz B (bak 50 l, 6,5 l/100): 79,825 l", () => {
    expect(excessLiters(A, 55, perKm)).toBeCloseTo(61.875, 6);
    expect(excessLiters(A, 50, 0.065)).toBeCloseTo(79.825, 6);
  });

  it("okno 12–13.11: 19,75 l (A) i 26,65 l (B); okna bez nadwyżki dają 0", () => {
    expect(excessLiters(A.slice(3), 55, perKm)).toBeCloseTo(19.75, 6);
    expect(excessLiters(A.slice(3), 50, 0.065)).toBeCloseTo(26.65, 6);
    expect(excessLiters(A.slice(0, 2), 55, perKm)).toBe(0);
    expect(excessLiters(A.slice(2, 4), 55, perKm)).toBe(0);
  });

  it("jedno tankowanie ponad bak: nadwyżka to reszta ponad pojemność", () => {
    expect(excessLiters([{ liters: 70, lo: 0, hi: 0 }], 55, perKm)).toBe(15);
  });

  it("dużo km między tankowaniami: wszystko mieści się w baku", () => {
    const fills = [
      { liters: 50, lo: 0, hi: 0 },
      { liters: 50, lo: 1000, hi: 1000 },
    ];
    expect(maxAbsorbedLiters(fills, 55, perKm)).toBe(100);
    expect(excessLiters(fills, 55, perKm)).toBe(0);
  });

  it("brak odczytów (zakres nieograniczony) nie daje nadwyżki", () => {
    const fills = [
      { liters: 50, lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY },
      { liters: 50, lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY },
    ];
    expect(excessLiters(fills, 55, perKm)).toBe(0);
  });
});

describe("zakres licznika w chwili zdarzenia", () => {
  const readings = [
    { id: "a", readAt: at("2026-11-02", "08:00"), km: 100, voided: false },
    { id: "b", readAt: at("2026-11-02", "12:00"), km: 200, voided: false },
  ];
  it("między odczytami: [ostatni przed, pierwszy po]", () => {
    expect(kmRangeAt(readings, at("2026-11-02", "10:00"))).toMatchObject({ lo: 100, hi: 200, noLaterReading: false });
  });
  it("po ostatnim odczycie: auto nie jechało (ZAŁ-4), zaznaczone", () => {
    expect(kmRangeAt(readings, at("2026-11-03", "10:00"))).toMatchObject({ lo: 200, hi: 200, noLaterReading: true });
  });
  it("przed pierwszym: dowolnie mało", () => {
    expect(kmRangeAt(readings, at("2026-11-01", "10:00"))).toMatchObject({ lo: Number.NEGATIVE_INFINITY, hi: 100 });
  });
});

describe("okna miesięczne (Europe/Warsaw)", () => {
  it("transakcja 30.11 23:30 czasu polskiego należy do listopada, choć w UTC to wciąż 30.11", () => {
    const late = { ...FUEL_TRANSACTIONS[0]!, id: "late", occurredAt: at("2026-12-01", "00:30") };
    const windows = monthlyWindows([...FUEL_TRANSACTIONS, late], OCTAVIA);
    expect(windows.map((w) => [w.month, w.transactions.length])).toEqual([
      ["2026-11", 5],
      ["2026-12", 1],
    ]);
  });
});
