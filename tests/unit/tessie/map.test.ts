import { describe, expect, it } from "vitest";
import { anchorOdometer, chargerType, mapCharges, mapDrives, MILES_TO_KM, odometerFromState, parseCompanyLocation, type MappedDrive } from "@/lib/tessie/map";
import { handleMockTessie } from "@/lib/tessie/mock-api";
import { MOCK_COMPANY_LOCATION, MOCK_VIN } from "@/lib/tessie/mock-data";
import type { TessieCharge } from "@/lib/tessie/schemas";

// Mapowanie Tessie (Z-14, D-012): allowlista pól (bez współrzędnych, adresów, prędkości), konwersja jednostek,
// klasyfikacja ładowarki i kotwiczenie licznika z /state. Dane wejściowe z atrapy (kształt prawdziwego API).

const NOW = new Date("2026-12-14T12:00:00Z");

async function mock(resource: string, query = "distance_format=km") {
  const request = new Request(`http://mock/${MOCK_VIN}/${resource}?${query}`, { headers: { Authorization: "Bearer mock" } });
  return (await handleMockTessie(request, MOCK_VIN, resource, NOW).json()) as Record<string, unknown>;
}

describe("allowlista: bez współrzędnych, adresów i prędkości", () => {
  it("przejazdy: tylko pola z listy", async () => {
    const { results } = (await mock("drives")) as { results: unknown[] };
    const raw = JSON.stringify(results);
    expect(raw).toContain("latitude"); // atrapa zwraca to, co prawdziwe API

    const { drives, invalid } = mapDrives(results);
    expect(invalid).toBe(0);
    expect(drives).toHaveLength(8);
    for (const d of drives) {
      expect(Object.keys(d).sort()).toEqual(["distance_km", "ended_at", "external_id", "odometer_end_km", "odometer_start_km", "started_at"]);
    }
    const mapped = JSON.stringify(drives);
    for (const forbidden of ["lat", "lng", "long", "location", "Kraków", "Rzeszów", "speed", "battery", "temperature", "50.0"]) {
      expect(mapped).not.toContain(forbidden);
    }
  });

  it("ładowania: tylko pola z listy, współrzędne nie wychodzą", async () => {
    const { results } = (await mock("charges")) as { results: unknown[] };
    const { charges } = mapCharges(results, MOCK_COMPANY_LOCATION);
    for (const c of charges) {
      expect(Object.keys(c).sort()).toEqual(["charger_type", "cost_pln", "ended_at", "energy_kwh", "external_id", "started_at"]);
    }
    const mapped = JSON.stringify(charges);
    for (const forbidden of ["lat", "lng", "location", "Kraków", "Supercharger Kraków", "odometer", "50.0", "19.9"]) {
      expect(mapped).not.toContain(forbidden);
    }
  });
});

describe("przejazdy", () => {
  it("identyfikatory i czasy jak w seedzie (Europe/Warsaw → UTC)", async () => {
    const { drives } = mapDrives(((await mock("drives")) as { results: unknown[] }).results);
    expect(drives[0]).toMatchObject({ external_id: "tessie-drive-1", started_at: "2026-11-16T07:05:00.000Z", ended_at: "2026-11-16T08:50:00.000Z", distance_km: 94 });
    expect(drives.map((d) => d.external_id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `tessie-drive-${n}`));
  });

  it("rekord spoza schematu: odrzucony i policzony, reszta zostaje", () => {
    const good = { id: 1, started_at: 1_763_276_700, ended_at: 1_763_283_000, odometer_distance: 10 };
    const { drives, invalid } = mapDrives([
      good,
      { ...good, id: 2, odometer_distance: -5 },
      { ...good, id: 3, odometer_distance: 999_999 },
      { ...good, id: 4, ended_at: good.started_at - 1 },
      { ...good, id: "5; drop table" },
      { ...good, id: 6, started_at: 1_763_276_700_000 }, // milisekundy zamiast sekund
      null,
    ]);
    expect(drives.map((d) => d.external_id)).toEqual(["tessie-drive-1"]);
    expect(invalid).toBe(6);
  });
});

describe("ładowania: typ ładowarki", () => {
  const base: TessieCharge = { id: 1, started_at: 1, ended_at: 1, is_supercharger: false, energy_added: 10 };

  it("Supercharger z flagi; firmowa w promieniu firmy; inaczej inna", () => {
    expect(chargerType({ ...base, is_supercharger: true }, MOCK_COMPANY_LOCATION)).toBe("supercharger");
    expect(chargerType({ ...base, latitude: 50.0414, longitude: 21.9992 }, MOCK_COMPANY_LOCATION)).toBe("company");
    expect(chargerType({ ...base, latitude: 50.06, longitude: 21.999 }, MOCK_COMPANY_LOCATION)).toBe("other"); // ok. 2 km
    expect(chargerType({ ...base, latitude: null, longitude: null }, MOCK_COMPANY_LOCATION)).toBe("other");
    expect(chargerType({ ...base, latitude: 50.0413, longitude: 21.999 }, null)).toBe("other");
  });

  it("dane z zadania: 16.11 firmowa 36 kWh / 28,80 zł, 17.11 Supercharger 38 kWh / 95 zł", async () => {
    const { charges } = mapCharges(((await mock("charges")) as { results: unknown[] }).results, MOCK_COMPANY_LOCATION);
    expect(charges).toEqual([
      { external_id: "tessie-charge-1", started_at: "2026-11-16T14:10:00.000Z", ended_at: "2026-11-16T14:10:00.000Z", energy_kwh: 36, cost_pln: 28.8, charger_type: "company" },
      { external_id: "tessie-charge-2", started_at: "2026-11-17T21:20:00.000Z", ended_at: "2026-11-17T21:20:00.000Z", energy_kwh: 38, cost_pln: 95, charger_type: "supercharger" },
    ]);
  });
});

describe("licznik z /state: jednostka z TESSIE_ODOMETER_UNIT (przegląd F7, M3)", () => {
  it("km: bez przeliczania; mi: × 1,609344", () => {
    const state = { vehicle_state: { odometer: 13118, timestamp: 1_765_000_000_000 } };
    expect(odometerFromState(state, "km").km).toBe(13118);
    expect(odometerFromState(state, "mi").km).toBe(21111.4);
  });
});

describe("licznik z /state: mile → km", () => {
  it("konwersja 1 mila = 1,609344 km, zaokrąglenie do 0,1 km", () => {
    const s = odometerFromState({ vehicle_state: { odometer: 1000, timestamp: 1_765_000_000_000 } }, "mi");
    expect(s.km).toBe(1609.3);
    expect(odometerFromState({ vehicle_state: { odometer: 13118 / MILES_TO_KM, timestamp: 1 } }, "mi").km).toBe(13118);
  });

  it("znacznik czasu w ms albo w s; auto w P albo bez biegu = zaparkowane", () => {
    expect(odometerFromState({ vehicle_state: { odometer: 1, timestamp: 1_765_000_000_000 } }, "mi").at.toISOString()).toBe("2025-12-06T05:46:40.000Z");
    expect(odometerFromState({ vehicle_state: { odometer: 1, timestamp: 1_765_000_000 } }, "mi").at.toISOString()).toBe("2025-12-06T05:46:40.000Z");
    expect(odometerFromState({ vehicle_state: { odometer: 1, timestamp: 1 }, drive_state: { shift_state: "D" } }, "mi").parked).toBe(false);
    expect(odometerFromState({ vehicle_state: { odometer: 1, timestamp: 1 }, drive_state: { shift_state: null } }, "mi").parked).toBe(true);
  });

  it("atrapa: stan w milach daje 13 118 km (licznik z zadania po ostatnim przejeździe)", async () => {
    const state = (await mock("state", "")) as { vehicle_state: { odometer: number; timestamp: number } };
    expect(state.vehicle_state.odometer).toBeCloseTo(8151.15, 2);
    expect(odometerFromState(state, "mi").km).toBe(13118);
  });
});

describe("kotwiczenie licznika", () => {
  it("dane zadania: liczniki jak w arkuszu Tessie (seed)", async () => {
    const { drives } = mapDrives(((await mock("drives")) as { results: unknown[] }).results);
    const anchored = anchorOdometer(drives, { km: 13118, at: NOW, parked: true });
    expect(anchored.map((d) => [d.odometer_start_km, d.odometer_end_km])).toEqual([
      [12400, 12494], [12494, 12590], [12590, 12675], [12675, 12761], [12761, 12923], [12923, 13088], [13088, 13103], [13103, 13118],
    ]);
  });

  const drive = (id: number, start: string, end: string, km: number): MappedDrive => ({
    external_id: `tessie-drive-${id}`, started_at: start, ended_at: end, distance_km: km, odometer_start_km: null, odometer_end_km: null,
  });
  const two = [drive(2, "2026-11-02T10:00:00.000Z", "2026-11-02T11:00:00.000Z", 50), drive(1, "2026-11-01T10:00:00.000Z", "2026-11-01T11:00:00.000Z", 30)];

  it("kolejność wejścia nie ma znaczenia", () => {
    expect(anchorOdometer(two, { km: 1000, at: NOW, parked: true }).map((d) => d.odometer_start_km)).toEqual([920, 950]);
  });

  it("bez kotwicy: auto jedzie, odczyt sprzed końca przejazdu, wynik ujemny, brak stanu", () => {
    const none = (ds: MappedDrive[]) => ds.every((d) => d.odometer_start_km === null && d.odometer_end_km === null);
    expect(none(anchorOdometer(two, { km: 1000, at: NOW, parked: false }))).toBe(true);
    expect(none(anchorOdometer(two, { km: 1000, at: new Date("2026-11-02T10:30:00Z"), parked: true }))).toBe(true);
    expect(none(anchorOdometer(two, { km: 60, at: NOW, parked: true }))).toBe(true);
    expect(none(anchorOdometer(two, null))).toBe(true);
    expect(anchorOdometer([], { km: 1, at: NOW, parked: true })).toEqual([]);
  });
});

describe("TESSIE_COMPANY_LOCATION", () => {
  it("szerokość,długość[,promień]; wartości spoza zakresu odrzucone", () => {
    expect(parseCompanyLocation("50.0413, 21.999")).toEqual({ lat: 50.0413, lng: 21.999, radiusM: 200 });
    expect(parseCompanyLocation("50.0413,21.999,350")).toEqual({ lat: 50.0413, lng: 21.999, radiusM: 350 });
    for (const bad of [undefined, "", "50", "abc,def", "91,10", "50,181", "50,20,0", "50,20,99999", "50,20,1,2"]) {
      expect(parseCompanyLocation(bad)).toBeNull();
    }
  });
});
