import { z } from "zod";

// Miejsce postoju auta (D-042, ulepszenie 4): admin wkleja współrzędne albo link z mapy. Rozpoznajemy:
// - „50.0412, 21.9991” (także ze spacją zamiast przecinka i przecinkiem dziesiętnym przy średniku: „50,0412; 21,9991”);
// - OpenStreetMap: ?mlat=…&mlon=… albo #map=zoom/lat/lng;
// - Google Maps: …/@lat,lng,zoom… albo ?q=lat,lng / ?query=lat,lng / ll=lat,lng.
// To miejsce firmy (parking), nie położenie auta z Tessie.

export type Coordinates = { lat: number; lng: number };

function valid(lat: number, lng: number): Coordinates | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  // Baza: numeric(8,6) i numeric(9,6).
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
}

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

export function parseCoordinates(raw: string): Coordinates | null {
  const text = raw.trim();
  if (!text || text.length > 2000) return null;

  const plain = new RegExp(String.raw`^${NUM}\s*[,\s]\s*${NUM}$`).exec(text);
  if (plain) return valid(Number(plain[1]), Number(plain[2]));
  const polish = /^(-?\d{1,3}(?:,\d+)?)\s*;\s*(-?\d{1,3}(?:,\d+)?)$/.exec(text);
  if (polish) return valid(Number(polish[1]!.replace(",", ".")), Number(polish[2]!.replace(",", ".")));

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;

  const mlat = url.searchParams.get("mlat");
  const mlon = url.searchParams.get("mlon");
  if (mlat && mlon) return valid(Number(mlat), Number(mlon));
  const hashMap = new RegExp(String.raw`map=\d{1,2}/${NUM}/${NUM}`).exec(url.hash);
  if (hashMap) return valid(Number(hashMap[1]), Number(hashMap[2]));
  const at = new RegExp(String.raw`/@${NUM},${NUM}`).exec(url.pathname);
  if (at) return valid(Number(at[1]), Number(at[2]));
  for (const key of ["q", "query", "ll"]) {
    const value = url.searchParams.get(key);
    const pair = value && new RegExp(String.raw`^${NUM},\s*${NUM}$`).exec(value);
    if (pair) return valid(Number(pair[1]), Number(pair[2]));
  }
  return null;
}

export const ParkingForm = z.object({
  label: z.string({ error: "Podaj nazwę miejsca." }).trim().min(1, { error: "Podaj nazwę miejsca." }).max(120, { error: "Nazwa miejsca: najwyżej 120 znaków." }),
  location: z.string({ error: "Wklej współrzędne albo link z mapy." }).transform((value, ctx) => {
    const coords = parseCoordinates(value);
    if (!coords) {
      ctx.addIssue({ code: "custom", message: "Nie rozpoznano miejsca. Wklej współrzędne (np. 50.0412, 21.9991) albo link z OpenStreetMap lub Google Maps." });
      return z.NEVER;
    }
    return coords;
  }),
});

export const CardLast4 = z
  .string({ error: "Podaj 4 ostatnie cyfry karty." })
  .trim()
  .regex(/^\d{4}$/, { error: "Karta: 4 ostatnie cyfry." });
