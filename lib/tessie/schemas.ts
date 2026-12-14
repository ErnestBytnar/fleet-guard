import { z } from "zod";

// Schematy odpowiedzi Tessie (https://developer.tessie.com, D-012). To jest allowlista pól (Z-14): zod obcina
// wszystko, czego tu nie ma, więc adresy, ścieżki, prędkości, temperatury i stan baterii nie wychodzą poza parser.
// Współrzędne ładowania są czytane tylko do zaklasyfikowania ładowarki (firmowa / inna) w lib/tessie/map.ts
// i nie trafiają do wyniku mapowania.
//
// Dane z zewnątrz walidujemy jak dane od użytkownika: zakresy chronią przed wartościami absurdalnymi
// (licznik 999 999, ujemne km). Rekord spoza schematu jest liczony jako odrzucony, nie przerywa synchronizacji.

// Sekundy Unix (dokumentacja: started_at i ended_at to „Unix timestamp in seconds”), lata 2000–2100.
const UnixSeconds = z.number().int().min(946_684_800).max(4_102_444_800);
const TessieId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const TessieDrive = z
  .object({
    id: TessieId,
    started_at: UnixSeconds,
    ended_at: UnixSeconds,
    // Przy distance_format=km w kilometrach. Przejazd nie ma licznika bezwzględnego (kotwica z /state).
    odometer_distance: z.number().min(0).max(2000),
  })
  .refine((d) => d.ended_at >= d.started_at);
export type TessieDrive = z.infer<typeof TessieDrive>;

export const TessieCharge = z
  .object({
    id: TessieId,
    started_at: UnixSeconds,
    ended_at: UnixSeconds,
    is_supercharger: z.boolean(),
    energy_added: z.number().min(0).max(500),
    cost: z.number().min(0).max(100_000).nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
  })
  .refine((c) => c.ended_at >= c.started_at);
export type TessieCharge = z.infer<typeof TessieCharge>;

// Lista: każdy rekord walidowany osobno (zły rekord nie odrzuca pozostałych).
export const TessieList = z.object({ results: z.array(z.unknown()).max(5000) });

export const TessieState = z.object({
  vehicle_state: z.object({
    // Jednostka nieopisana w dokumentacji; przyjmujemy mile (D-012), konwersja w map.ts. Limit = 9 999 999 km
    // (limit bazy w record_tessie_sync): większa wartość odrzucałaby całą paczkę przy każdej synchronizacji.
    odometer: z.number().min(0).max(6_213_711),
    // Przykład w dokumentacji ma 13 cyfr (milisekundy).
    timestamp: z.number().int().positive(),
  }),
  drive_state: z.object({ shift_state: z.string().max(10).nullable().optional() }).nullable().optional(),
});
export type TessieState = z.infer<typeof TessieState>;
