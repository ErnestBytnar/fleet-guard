import { describe, expect, it } from "vitest";
import { stickerTarget } from "@/lib/vehicles/sticker-target";

// Naklejka QR na aucie (ulepszenie 8): link z id auta, bez tokenu. Po zalogowaniu: odbiór albo zwrot własnej
// rezerwacji tego auta, a gdy jej nie ma, formularz rezerwacji z wybranym autem.
const CAR = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";
const now = new Date("2026-12-26T10:00:00Z");
const at = (m: number) => new Date(now.getTime() + m * 60_000);
const r = (id: string, over: Partial<Parameters<typeof stickerTarget>[0][number]>) => ({
  id,
  vehicleId: CAR,
  status: "booked" as const,
  releasedAt: null,
  start: at(-10),
  end: at(110),
  ...over,
});

describe("stickerTarget", () => {
  it("wydane auto (także po czasie): zwrot", () => {
    expect(stickerTarget([r("a", { status: "in_use", start: at(-300), end: at(-60) })], CAR, now)).toBe("/moje/a");
  });

  it("rezerwacja do odebrania (od 15 min przed początkiem): odbiór", () => {
    expect(stickerTarget([r("b", { start: at(15) })], CAR, now)).toBe("/moje/b");
  });

  it("za wcześnie, inne auto, zwolniona albo po końcu: formularz z tym autem", () => {
    for (const list of [[r("c", { start: at(16) })], [r("d", { vehicleId: OTHER })], [r("e", { releasedAt: at(-1) })], [r("f", { start: at(-120), end: at(-1) })], []]) {
      expect(stickerTarget(list, CAR, now)).toBe(`/rezerwuj?auto=${CAR}`);
    }
  });
});
