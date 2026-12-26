import { describe, expect, it } from "vitest";
import { CardLast4, ParkingForm, parseCoordinates } from "@/lib/vehicles/parking";

// Miejsce postoju z wklejonych współrzędnych albo linku z mapy (ulepszenie 4).
describe("parseCoordinates", () => {
  const rzeszow = { lat: 50.041187, lng: 21.999121 };

  it("współrzędne wpisane ręcznie", () => {
    expect(parseCoordinates("50.041187, 21.999121")).toEqual(rzeszow);
    expect(parseCoordinates("50.041187 21.999121")).toEqual(rzeszow);
    expect(parseCoordinates("50,041187; 21,999121")).toEqual(rzeszow);
    expect(parseCoordinates("50.0411874, 21.9991206")).toEqual({ lat: 50.041187, lng: 21.999121 });
  });

  it("linki OpenStreetMap i Google Maps", () => {
    expect(parseCoordinates("https://www.openstreetmap.org/?mlat=50.041187&mlon=21.999121#map=18/50.04/21.99")).toEqual(rzeszow);
    expect(parseCoordinates("https://www.openstreetmap.org/#map=18/50.041187/21.999121")).toEqual(rzeszow);
    expect(parseCoordinates("https://www.google.com/maps/@50.041187,21.999121,17z")).toEqual(rzeszow);
    expect(parseCoordinates("https://www.google.com/maps/place/Parking/@50.041187,21.999121,17z/data=!3m1")).toEqual(rzeszow);
    expect(parseCoordinates("https://maps.google.com/?q=50.041187,21.999121")).toEqual(rzeszow);
    expect(parseCoordinates("https://www.google.com/maps/search/?api=1&query=50.041187,21.999121")).toEqual(rzeszow);
  });

  it("poza zakresem, tekst, inne protokoły i skrócone linki bez współrzędnych: null", () => {
    for (const bad of ["91, 20", "50, 181", "Rzeszów, ul. Kwiatkowskiego", "javascript:alert(1)", "https://maps.app.goo.gl/abc123", ""]) {
      expect(parseCoordinates(bad), bad).toBeNull();
    }
  });
});

describe("ParkingForm i CardLast4", () => {
  it("nazwa i miejsce", () => {
    expect(ParkingForm.parse({ label: " Parking firmy ", location: "50.041187, 21.999121" })).toEqual({ label: "Parking firmy", location: { lat: 50.041187, lng: 21.999121 } });
    expect(ParkingForm.safeParse({ label: "", location: "50, 20" }).success).toBe(false);
    expect(ParkingForm.safeParse({ label: "Parking", location: "gdzieś" }).success).toBe(false);
  });

  it("karta: dokładnie 4 cyfry", () => {
    expect(CardLast4.parse(" 4417 ")).toBe("4417");
    for (const bad of ["441", "44171", "44a7", ""]) expect(CardLast4.safeParse(bad).success, bad).toBe(false);
  });
});
