import { z } from "zod";
import { MILES_TO_KM } from "./map";
import { MOCK_CHARGES, MOCK_DRIVES, MOCK_ODOMETER_KM, MOCK_VIN } from "./mock-data";

// Atrapa API Tessie na poziomie HTTP (D-012): ten sam kształt odpowiedzi co prawdziwe API, łącznie z polami,
// których mapowanie nie przepuszcza (współrzędne, adresy, prędkości). Route handler
// (app/api/mock/tessie/[vin]/[resource]) odpowiada tylko przy TESSIE_MODE=mock; testy wołają tę funkcję wprost.
// Dane są fikcyjne (treść zadania), więc atrapa nie wymaga prawdziwego tokenu, ale wymaga nagłówka Bearer,
// żeby klient był testowany tak, jak będzie działał z prawdziwym API.

const Resource = z.enum(["drives", "charges", "state"]);

const ListQuery = z.object({
  distance_format: z.enum(["mi", "km"]).default("mi"),
  from: z.coerce.number().int().min(0).optional(),
  to: z.coerce.number().int().min(0).optional(),
});

const BEARER = /^Bearer \S{1,512}$/;

function inWindow(startedAt: number, from?: number, to?: number): boolean {
  return (from === undefined || startedAt >= from) && (to === undefined || startedAt <= to);
}

export function handleMockTessie(request: Request, vin: string, resource: string, now: Date = new Date()): Response {
  if (!BEARER.test(request.headers.get("authorization") ?? "")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const kind = Resource.safeParse(resource);
  if (vin !== MOCK_VIN || !kind.success) return Response.json({ error: "Not found" }, { status: 404 });

  const params = Object.fromEntries(new URL(request.url).searchParams);

  if (kind.data === "state") {
    const ms = now.getTime();
    return Response.json({
      vin: MOCK_VIN,
      state: "online",
      display_name: "Tesla firmowa",
      drive_state: { shift_state: "P", latitude: 50.0413, longitude: 21.999, heading: 90, speed: null, timestamp: ms },
      vehicle_state: { odometer: MOCK_ODOMETER_KM / MILES_TO_KM, timestamp: ms, locked: true, car_version: "2026.44.1" },
      charge_state: { battery_level: 64, charging_state: "Disconnected", timestamp: ms },
      gui_settings: { gui_distance_units: "km/hr" },
    });
  }

  const query = ListQuery.safeParse(params);
  if (!query.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { from, to } = query.data;
  const distance = (km: number) => (query.data.distance_format === "km" ? km : km / MILES_TO_KM);

  if (kind.data === "drives") {
    return Response.json({
      results: MOCK_DRIVES.filter((d) => inWindow(d.startedAt, from, to)).map((d) => ({
        id: d.id,
        started_at: d.startedAt,
        ended_at: d.endedAt,
        starting_location: d.from.name,
        starting_latitude: d.from.lat,
        starting_longitude: d.from.lng,
        ending_location: d.to.name,
        ending_latitude: d.to.lat,
        ending_longitude: d.to.lng,
        starting_battery: 80,
        ending_battery: 60,
        average_inside_temperature: 21,
        average_outside_temperature: 4,
        average_speed: 62,
        max_speed: 121,
        rated_range_used: distance(d.km * 1.1),
        odometer_distance: distance(d.km),
        autopilot_distance: null,
        energy_used: d.km * 0.15,
        tag: null,
      })),
    });
  }

  return Response.json({
    results: MOCK_CHARGES.filter((c) => inWindow(c.startedAt, from, to)).map((c) => ({
      id: c.id,
      started_at: c.startedAt,
      ended_at: c.endedAt,
      location: c.place.name,
      latitude: c.place.lat,
      longitude: c.place.lng,
      is_supercharger: c.supercharger,
      odometer: c.odometerKm / MILES_TO_KM,
      energy_added: c.kwh,
      energy_used: c.kwh * 1.05,
      miles_added: distance(c.kwh * 6),
      miles_added_ideal: distance(c.kwh * 6.5),
      starting_battery: 20,
      ending_battery: 80,
      cost: c.cost,
    })),
  });
}
