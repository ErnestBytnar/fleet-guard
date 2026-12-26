import { describe, expect, it } from "vitest";
import { PriceEntryForm, sniffPhoto, vehicleColumns, VehicleForm } from "@/lib/vehicles/input";

// Formularz auta i rozpoznanie zdjęcia (D-044): typ po zawartości, nie po nazwie; liczby z polskim przecinkiem.

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...new TextEncoder().encode(p)] : p)));

describe("sniffPhoto", () => {
  it("JPG, PNG i WebP po nagłówku", () => {
    expect(sniffPhoto(bytes([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ ext: "jpg", mime: "image/jpeg" });
    expect(sniffPhoto(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toEqual({ ext: "png", mime: "image/png" });
    expect(sniffPhoto(bytes("RIFF", [0, 0, 0, 0], "WEBP"))).toEqual({ ext: "webp", mime: "image/webp" });
  });

  it("SVG, HTML, GIF, PDF i plik z rozszerzeniem .jpg bez nagłówka odrzucone", () => {
    for (const evil of ["<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>", "<!doctype html><script>", "GIF89a", "%PDF-1.7", "RIFF\0\0\0\0WAVE"]) {
      expect(sniffPhoto(bytes(evil)), evil).toBeNull();
    }
    expect(sniffPhoto(new Uint8Array())).toBeNull();
  });
});

describe("VehicleForm", () => {
  const ice = { plate: " rz  1234a ", name: "Skoda Octavia", bodyType: "kombi", kind: "ice", tank: "50", consumption: "6,5", price: "6,10" };

  it("spalinowe: numer ujednolicony, przecinek dziesiętny, kolumny bazy z normą spalania", () => {
    const form = VehicleForm.parse(ice);
    expect(vehicleColumns(form)).toEqual({
      plate: "RZ 1234A",
      name: "Skoda Octavia",
      body_type: "kombi",
      fuel_price_pln: 6.1,
      tank_capacity_l: 50,
      fuel_norm_l_100km: 6.5,
    });
  });

  it("elektryczne: kWh/100 km, bez baku", () => {
    const form = VehicleForm.parse({ ...ice, kind: "ev", tank: undefined, consumption: "15", price: "0,80" });
    expect(vehicleColumns(form)).toEqual({ plate: "RZ 1234A", name: "Skoda Octavia", body_type: "kombi", fuel_price_pln: 0.8, energy_kwh_100km: 15 });
  });

  it("odrzuca: zły numer, zero, ujemne, za dużo miejsc po przecinku, brak nadwozia", () => {
    const bad = [
      { plate: "1234" },
      { plate: "RZ1234A" },
      { consumption: "0" },
      { consumption: "-6" },
      { price: "6,101" },
      { tank: "1000" },
      { bodyType: "kabriolet" },
      { name: "  " },
    ];
    for (const change of bad) expect(VehicleForm.safeParse({ ...ice, ...change }).success, JSON.stringify(change)).toBe(false);
  });
});

describe("PriceEntryForm (D-049)", () => {
  const form = PriceEntryForm("2026-12-26");
  it("cena z przecinkiem i data w zakresie", () => {
    expect(form.parse({ price: "6,39", validFrom: "2026-11-15" })).toEqual({ price: 6.39, validFrom: "2026-11-15" });
    expect(form.parse({ price: "6.4", validFrom: "2027-12-26" }).validFrom).toBe("2027-12-26");
  });
  it("odrzuca datę sprzed 2020, ponad rok naprzód i zły format oraz cenę 0", () => {
    for (const bad of [
      { price: "6,39", validFrom: "2019-12-31" },
      { price: "6,39", validFrom: "2027-12-27" },
      { price: "6,39", validFrom: "15.11.2026" },
      { price: "0", validFrom: "2026-11-15" },
    ]) expect(form.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
