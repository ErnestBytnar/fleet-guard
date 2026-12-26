import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { BODY_TYPES, type BodyType } from "./input";

// Auta dla /auta (admin) i podpisane adresy zdjęć z prywatnego bucketu (D-044). Sesja użytkownika: RLS decyduje.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const PHOTO_BUCKET = "vehicle-photos";
const SIGNED_URL_SECONDS = 3600;

const decimal = z.union([z.number(), z.string()]).transform(Number).nullable();
const Row = z.object({
  id: z.guid(),
  plate: z.string(),
  name: z.string(),
  kind: z.enum(["ice", "ev"]),
  body_type: z.enum(BODY_TYPES).nullable(),
  tank_capacity_l: decimal,
  fuel_norm_l_100km: decimal,
  energy_kwh_100km: decimal,
  fuel_price_pln: decimal,
  photo_path: z.string().nullable(),
  is_active: z.boolean(),
  parking_lat: decimal,
  parking_lng: decimal,
  parking_label: z.string().nullable(),
  cards: z.array(z.object({ id: z.guid(), last4: z.string(), is_active: z.boolean() })),
});

export type AdminVehicle = {
  id: string;
  plate: string;
  name: string;
  kind: "ice" | "ev";
  bodyType: BodyType | null;
  tankL: number | null;
  consumption: number | null; // l/100 km (spalinowe) albo kWh/100 km (elektryczne)
  price: number | null; // zł/l albo zł/kWh
  photoPath: string | null;
  isActive: boolean;
  parking: { lat: number; lng: number; label: string } | null;
  cards: { id: string; last4: string; active: boolean }[];
};

const COLUMNS =
  "id, plate, name, kind, body_type, tank_capacity_l, fuel_norm_l_100km, energy_kwh_100km, fuel_price_pln, photo_path, is_active, " +
  "parking_lat, parking_lng, parking_label, cards:fuel_cards(id, last4, is_active)";

function map(row: z.infer<typeof Row>): AdminVehicle {
  return {
    id: row.id,
    plate: row.plate,
    name: row.name,
    kind: row.kind,
    bodyType: row.body_type,
    tankL: row.tank_capacity_l,
    consumption: row.kind === "ice" ? row.fuel_norm_l_100km : row.energy_kwh_100km,
    price: row.fuel_price_pln,
    photoPath: row.photo_path,
    isActive: row.is_active,
    parking:
      row.parking_lat !== null && row.parking_lng !== null && row.parking_label !== null
        ? { lat: row.parking_lat, lng: row.parking_lng, label: row.parking_label }
        : null,
    cards: row.cards.map((c) => ({ id: c.id, last4: c.last4, active: c.is_active })).sort((a, b) => Number(b.active) - Number(a.active)),
  };
}

// Czego brakuje autu (ulepszenie 4): bez karty każde tankowanie da alert R-08, bez spalania i ceny raport kosztów
// pominie auto, bez miejsca postoju formularz rezerwacji nie pokaże mapy.
export function missingData(v: Pick<AdminVehicle, "kind" | "consumption" | "price" | "parking" | "cards">): string[] {
  const missing: string[] = [];
  if (v.kind === "ice" && !v.cards.some((c) => c.active)) missing.push("karta paliwowa");
  if (v.consumption == null) missing.push("spalanie");
  if (v.price == null) missing.push("cena");
  if (!v.parking) missing.push("miejsce postoju");
  return missing;
}

function fail(what: string, error: { code?: string } | null): never {
  console.error(`vehicles: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

export async function listAllVehicles(supabase: Supabase): Promise<AdminVehicle[]> {
  const { data, error } = await supabase.from("vehicles").select(COLUMNS).order("is_active", { ascending: false }).order("name");
  if (error) fail("vehicles", error);
  const parsed = z.array(Row).safeParse(data);
  if (!parsed.success) fail("vehicles", null);
  return parsed.data.map(map);
}

export async function getVehicle(supabase: Supabase, id: string): Promise<AdminVehicle | null> {
  const { data, error } = await supabase.from("vehicles").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) fail("vehicle", error);
  if (!data) return null;
  const parsed = Row.safeParse(data);
  if (!parsed.success) fail("vehicle", null);
  return map(parsed.data);
}

// Podpisane adresy (1 h) dla ścieżek zdjęć; brak zdjęcia albo błąd Storage = brak miniatury, a nie błąd strony.
export async function signedPhotoUrls(supabase: Supabase, paths: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(paths.filter((p): p is string => !!p))];
  const urls = new Map<string, string>();
  if (wanted.length === 0) return urls;
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(wanted, SIGNED_URL_SECONDS);
  if (error || !data) {
    console.warn("vehicles: signed urls failed", { code: error?.name ?? "no_data" });
    return urls;
  }
  for (const item of data) if (item.path && item.signedUrl && !item.error) urls.set(item.path, item.signedUrl);
  return urls;
}

// Historia cen auta (D-049), od najnowszej. Czyta admin i księgowość (RLS).
export type PriceEntry = { id: string; validFrom: string; price: number };
const PriceRow = z.object({ id: z.guid(), valid_from: z.string(), price_pln: decimal.unwrap() });

export async function listVehiclePrices(supabase: Supabase, vehicleId: string): Promise<PriceEntry[]> {
  const { data, error } = await supabase
    .from("vehicle_prices")
    .select("id, valid_from, price_pln")
    .eq("vehicle_id", vehicleId)
    .order("valid_from", { ascending: false })
    .limit(200);
  const parsed = z.array(PriceRow).safeParse(data);
  if (error || !parsed.success) {
    console.error("vehicles: prices failed", { code: error?.code ?? "parse" });
    throw new Error("Nie udało się pobrać historii cen.");
  }
  return parsed.data.map((p) => ({ id: p.id, validFrom: p.valid_from, price: p.price_pln }));
}
