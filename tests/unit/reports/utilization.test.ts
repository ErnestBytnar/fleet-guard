import { describe, expect, it } from "vitest";
import type { CostData, CostVehicle } from "@/lib/reports/costs";
import { easterSunday, polishHolidays, workingDays } from "@/lib/reports/holidays";
import { utilization } from "@/lib/reports/utilization";

describe("święta i dni robocze (D-057)", () => {
  it("Wielkanoc i święta ruchome", () => {
    expect([2024, 2025, 2026, 2027].map(easterSunday)).toEqual(["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28"]);
    const h = polishHolidays(2026);
    expect(h.get("2026-04-06")).toBe("Poniedziałek Wielkanocny");
    expect(h.get("2026-06-04")).toBe("Boże Ciało");
    expect(h.get("2026-11-11")).toBe("Narodowe Święto Niepodległości");
    expect(h.has("2026-12-24")).toBe(true);
    expect(polishHolidays(2024).has("2024-12-24")).toBe(false); // Wigilia wolna od 2025 r.
  });

  it("maj 2026: 21 dni pon.–pt., 1 maja wolny = 20; grudzień 2026: 23 − Wigilia − Boże Narodzenie = 21", () => {
    expect(workingDays("2026-05-01", "2026-05-31")).toHaveLength(20);
    expect(workingDays("2026-12-01", "2026-12-31")).toHaveLength(21);
    expect(workingDays("2026-11-07", "2026-11-08")).toEqual([]); // weekend
  });
});

const car = (id: string, name: string): CostVehicle & { active: boolean } => ({ id, name, plate: `RZ ${id}`, kind: "ice", consumption: 6.5, price: 6.2, active: true });
const empty: CostData = { usages: [], vehicles: [], cardPlnByVehicle: new Map() };

describe("wykorzystanie floty (D-057)", () => {
  it("dzień z rezerwacją w czasie lokalnym; weekend się nie liczy; rezerwacja przez północ = dwa dni", () => {
    const period = { from: "2026-11-02", to: "2026-11-08" }; // pon.–niedz., 5 dni roboczych
    const { rows, days } = utilization(
      period,
      [car("a", "Octavia"), car("b", "Fabia"), { ...car("c", "Stare auto"), active: false }],
      [
        { vehicleId: "a", start: new Date("2026-11-02T21:00:00Z"), end: new Date("2026-11-03T07:00:00Z") }, // pon. 22:00 – wt. 8:00
        { vehicleId: "b", start: new Date("2026-11-07T08:00:00Z"), end: new Date("2026-11-07T12:00:00Z") }, // sobota
        { vehicleId: "a", start: new Date("2026-11-02T22:30:00Z"), end: new Date("2026-11-02T23:30:00Z") }, // wt. 00:30 lokalnie
      ],
      {
        ...empty,
        usages: [
          { usageId: "u1", checkedOutAt: new Date("2026-11-02T21:00:00Z"), userId: "x", person: "X", vehicle: car("a", "Octavia"), odoFrom: 100, odoTo: 220, returned: true, km: 120, price: 6.2, cost: 48.36 },
        ],
      },
    );
    expect(days).toBe(5);
    expect(rows.map((r) => r.vehicle.name)).toEqual(["Fabia", "Octavia"]); // nieaktywne auto bez danych pominięte, sortowanie od najniższego
    const octavia = rows.find((r) => r.vehicle.id === "a")!;
    expect([octavia.daysUsed, octavia.pct, octavia.km, octavia.cost, octavia.costPerKm, octavia.low]).toEqual([2, 40, 120, 48.36, 0.4, false]);
    const fabia = rows.find((r) => r.vehicle.id === "b")!;
    expect([fabia.daysUsed, fabia.pct, fabia.km, fabia.costPerKm, fabia.low]).toEqual([0, 0, null, null, true]);
  });
});
