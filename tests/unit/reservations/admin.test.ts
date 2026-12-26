import { describe, expect, it } from "vitest";
import { adminActionFor } from "@/lib/reservations/admin";

// Akcje admina na rezerwacji (D-048): te same granice co w bazie. Przyszła (początek ponad 30 min od teraz):
// przeniesienie albo anulowanie; rozpoczęta i nieodebrana: skrócenie albo anulowanie; wydana: zwrot.
const now = new Date("2026-12-26T10:00:00Z");
const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const r = (over: Partial<Parameters<typeof adminActionFor>[0]>) =>
  adminActionFor({ status: "booked", releasedAt: null, start: at(120), end: at(240), ...over }, now);

describe("adminActionFor", () => {
  it("przyszła ponad 30 min: zmiana", () => {
    expect(r({})).toBe("change");
    expect(r({ start: at(31) })).toBe("change");
  });

  it("od 30 min przed początkiem i w trakcie: poprawka (D-040)", () => {
    expect(r({ start: at(30) })).toBe("amend");
    expect(r({ start: at(-10), end: at(60) })).toBe("amend");
  });

  it("wydana: zwrot, także po czasie", () => {
    expect(r({ status: "in_use", start: at(-300), end: at(-60) })).toBe("return");
  });

  it("zakończona, anulowana, zwolniona, zwrócona: bez akcji", () => {
    expect(r({ start: at(-120), end: at(-1) })).toBe("none");
    expect(r({ status: "cancelled" })).toBe("none");
    expect(r({ releasedAt: at(-5) })).toBe("none");
    expect(r({ status: "returned" })).toBe("none");
  });
});
