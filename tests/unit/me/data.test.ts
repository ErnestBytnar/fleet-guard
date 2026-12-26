import { describe, expect, it } from "vitest";
import { myDataCsvFiles, myDataJson, myDataZip } from "@/lib/me/data";

const data = {
  generated_at: "2026-12-26T10:00:00Z",
  profile: { id: "u1", email: "jan@firma.pl", display_name: "=HYPERLINK(\"x\")", is_active: true, created_at: "2026-01-01T00:00:00Z" },
  role: "employee",
  role_granted_at: "2026-01-01T00:00:00Z",
  reservations: [{ id: "r1", vehicle: "Skoda Octavia RZ 1234A", start: "2026-10-01T06:00:00Z", end: "2026-10-01T14:00:00Z", purpose: "Klient", status: "active", created_by: "inna osoba" }],
  odometer_readings: [{ id: "o1", vehicle: "Skoda Octavia RZ 1234A", km: 45100.5, read_at: "2026-10-01T06:05:00Z", source: "manual", recorded_by: "ja" }],
  alerts: [],
};

describe("Moje dane: pliki (D-056)", () => {
  it("ZIP z profilem i plikami sekcji; CSV przez lib/csv/export (BOM, średnik, neutralizacja formuł)", () => {
    const files = myDataCsvFiles(data);
    expect(files.map((f) => f.name)).toContain("profil.csv");
    expect(files.map((f) => f.name)).toContain("rezerwacje.csv");
    const profile = String(files.find((f) => f.name === "profil.csv")!.content);
    expect(profile.startsWith("\uFEFF")).toBe(true);
    expect(profile).toContain("'=HYPERLINK");
    const reservations = String(files.find((f) => f.name === "rezerwacje.csv")!.content);
    expect(reservations).toContain("inna osoba");
    expect(reservations).toContain("2026-10-01 08:00;2026-10-01 16:00"); // czas warszawski (UTC+2)
    expect(String(files.find((f) => f.name === "odczyty.csv")!.content)).toMatch(/;45\s?100,50;/);
    const zip = myDataZip(data, new Date("2026-12-26T10:00:00Z"));
    expect(Array.from(zip.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it("JSON bez zmian treści", () => {
    expect(JSON.parse(myDataJson(data))).toEqual(data);
  });
});
