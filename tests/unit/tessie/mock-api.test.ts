import { describe, expect, it } from "vitest";
import { MILES_TO_KM } from "@/lib/tessie/map";
import { handleMockTessie } from "@/lib/tessie/mock-api";
import { MOCK_VIN, mockAllowed } from "@/lib/tessie/mock-data";

// Atrapa Tessie zachowuje się jak prawdziwe API tam, gdzie może to ukryć błąd klienta: bez nagłówka Bearer 401,
// domyślnie mile (brak distance_format=km wyszedłby w testach), filtr okna from/to.

const req = (path: string, auth = true) =>
  new Request(`http://mock/${path}`, { headers: auth ? { Authorization: "Bearer mock" } : {} });

describe("atrapa Tessie", () => {
  it("bez nagłówka Bearer: 401", () => {
    expect(handleMockTessie(req(`${MOCK_VIN}/drives`, false), MOCK_VIN, "drives").status).toBe(401);
  });

  it("inny VIN albo zasób: 404", () => {
    expect(handleMockTessie(req("5YJ3E7EA1PF000999/drives"), "5YJ3E7EA1PF000999", "drives").status).toBe(404);
    expect(handleMockTessie(req(`${MOCK_VIN}/location`), MOCK_VIN, "location").status).toBe(404);
  });

  it("domyślnie mile, z distance_format=km kilometry", async () => {
    const mi = (await handleMockTessie(req(`${MOCK_VIN}/drives`), MOCK_VIN, "drives").json()) as { results: { odometer_distance: number }[] };
    const km = (await handleMockTessie(req(`${MOCK_VIN}/drives?distance_format=km`), MOCK_VIN, "drives").json()) as typeof mi;
    expect(km.results[0]!.odometer_distance).toBe(94);
    expect(mi.results[0]!.odometer_distance).toBeCloseTo(94 / MILES_TO_KM, 6);
  });

  it("okno from/to w sekundach Unix", async () => {
    const from = Date.parse("2026-11-17T00:00:00Z") / 1000;
    const to = Date.parse("2026-11-18T00:00:00Z") / 1000;
    const body = (await handleMockTessie(req(`${MOCK_VIN}/drives?distance_format=km&from=${from}&to=${to}`), MOCK_VIN, "drives").json()) as { results: { id: number }[] };
    expect(body.results.map((d) => d.id)).toEqual([3, 4, 5]);
  });
});

describe("atrapa a produkcja (Z-11)", () => {
  it("działa tylko przy TESSIE_MODE=mock i poza produkcją Vercel", () => {
    expect(mockAllowed({ TESSIE_MODE: "mock" })).toBe(true);
    expect(mockAllowed({ TESSIE_MODE: "mock", VERCEL_ENV: "preview" })).toBe(true);
    expect(mockAllowed({ TESSIE_MODE: "mock", VERCEL_ENV: "production" })).toBe(false);
    expect(mockAllowed({ TESSIE_MODE: "real" })).toBe(false);
    expect(mockAllowed({ TESSIE_MODE: "MOCK" })).toBe(false);
    expect(mockAllowed({})).toBe(false);
  });
});
