import { describe, expect, it } from "vitest";

// Strażnik konfiguracji: logika czasu (Europe/Warsaw, zmiana czasu) musi być testowana
// w znanej strefie, inaczej wynik zależy od laptopa, na którym biegną testy.
describe("środowisko testów", () => {
  it("działa w strefie UTC", () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("UTC");
    expect(new Date("2026-10-25T12:00:00Z").getTimezoneOffset()).toBe(0);
  });
});
