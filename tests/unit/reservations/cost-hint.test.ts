import { describe, expect, it } from "vitest";
import { costHints, parseKm } from "@/lib/reservations/cost-hint";

const cars = [
  { id: "o", name: "Octavia", kind: "ice" as const, consumption: 6.5, price: 6.2 },
  { id: "f", name: "Fabia", kind: "ice" as const, consumption: 5.5, price: 6.2 },
  { id: "t", name: "Tesla", kind: "ev" as const, consumption: 16, price: 1.1 },
  { id: "x", name: "Bez ceny", kind: "ice" as const, consumption: 7, price: null },
];

describe("podpowiedź tańszego auta (D-058)", () => {
  it("szacunek km × spalanie × cena, najtańsze oznaczone, zajęte pominięte, bez ceny na końcu", () => {
    const hints = costHints(cars, 100, new Set());
    expect(hints.map((h) => [h.name, h.cost, h.cheapest])).toEqual([
      ["Tesla", 17.6, true],
      ["Fabia", 34.1, false],
      ["Octavia", 40.3, false],
      ["Bez ceny", null, false],
    ]);
    const busyTesla = costHints(cars, 100, new Set(["t"]));
    expect(busyTesla.map((h) => h.name)).not.toContain("Tesla");
    expect(busyTesla.find((h) => h.cheapest)?.name).toBe("Fabia");
  });

  it("km: liczba całkowita 1–5000", () => {
    expect(parseKm("120")).toBe(120);
    expect(["0", "5001", "12.5", "-3", "abc", "", undefined].map(parseKm)).toEqual([null, null, null, null, null, null, null]);
  });
});
