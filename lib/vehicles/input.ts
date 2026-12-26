import { z } from "zod";

// Formularz auta (/auta, D-044). Te same zasady co w bazie (CHECK > 0, format numeru, długość nazwy, enum nadwozia);
// o tym, co przejdzie, decyduje baza. Liczby z polskim przecinkiem („6,5”, „6,10”).

export const BODY_TYPES = ["sedan", "kombi", "hatchback", "suv", "van"] as const;
export type BodyType = (typeof BODY_TYPES)[number];
export const BODY_LABELS: Record<BodyType, string> = { sedan: "sedan", kombi: "kombi", hatchback: "hatchback", suv: "SUV", van: "van" };

function decimal(label: string, max: number, digits: number) {
  const pattern = new RegExp(`^\\d{1,${String(Math.trunc(max)).length}}([.,]\\d{1,${digits}})?$`);
  return z
    .string({ error: `${label}: podaj liczbę.` })
    .trim()
    .regex(pattern, { error: `${label}: liczba większa od zera, najwyżej ${digits} miejsca po przecinku.` })
    .transform((value) => Number(value.replace(",", ".")))
    .refine((value) => value > 0 && value <= max, { error: `${label}: liczba większa od zera, najwyżej ${max}.` });
}

const common = {
  plate: z
    .string({ error: "Podaj numer rejestracyjny." })
    .transform((value) => value.trim().toUpperCase().replace(/\s+/g, " "))
    .pipe(z.string().regex(/^[A-Z]{1,3} [A-Z0-9]{3,5}$/, { error: "Numer rejestracyjny w formacie „RZ 1234A” (wyróżnik, spacja, reszta)." })),
  name: z.string({ error: "Podaj markę i model." }).trim().min(1, { error: "Podaj markę i model." }).max(60, { error: "Marka i model: najwyżej 60 znaków." }),
  bodyType: z.enum(BODY_TYPES, { error: "Wybierz typ nadwozia." }),
  consumption: decimal("Spalanie na 100 km", 99, 2),
  price: decimal("Cena", 9999, 2),
};

const IceFields = z.object({ ...common, kind: z.literal("ice"), tank: decimal("Pojemność baku", 999, 1) });
const EvFields = z.object({ ...common, kind: z.literal("ev") });
export const VehicleForm = z.discriminatedUnion("kind", [IceFields, EvFields], { error: "Wybierz rodzaj napędu." });
export type VehicleForm = z.infer<typeof VehicleForm>;

// Kolumny bazy dla rodzaju auta: spalanie spalinowego to norma czytana też przez R-01 i R-03 (D-044).
export function vehicleColumns(form: VehicleForm) {
  const base = { plate: form.plate, name: form.name, body_type: form.bodyType, fuel_price_pln: form.price };
  return form.kind === "ice"
    ? { ...base, tank_capacity_l: form.tank, fuel_norm_l_100km: form.consumption }
    : { ...base, energy_kwh_100km: form.consumption };
}

// Zdjęcie: JPG, PNG albo WebP do 3 MB, rozpoznane po zawartości (nagłówek pliku), nie po nazwie ani typie
// podanym przez przeglądarkę. Bucket w Storage ma te same ograniczenia.
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export type PhotoType = { ext: "jpg" | "png" | "webp"; mime: "image/jpeg" | "image/png" | "image/webp" };

export function sniffPhoto(bytes: Uint8Array): PhotoType | null {
  const at = (i: number) => bytes[i];
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => at(i) === b)) return { ext: "png", mime: "image/png" };
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" };
  return null;
}

// Cena od dnia (historia cen, D-049): data lokalna od 2020-01-01 do roku naprzód.
export function PriceEntryForm(today: string) {
  const maxDay = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  return z.object({
    price: decimal("Cena", 9999, 2),
    validFrom: z
      .string({ error: "Podaj datę, od której obowiązuje cena." })
      .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Podaj datę, od której obowiązuje cena." })
      .refine((d) => d >= "2020-01-01" && d <= maxDay, { error: "Data: od 2020-01-01 do roku naprzód." }),
  });
}
