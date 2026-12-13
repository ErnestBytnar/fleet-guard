import { describe, expect, it } from "vitest";
import { parseTstzRange, toTstzRange } from "@/lib/time";

describe("tstzrange z PostgREST", () => {
  it("parsuje zakres [) w formacie wyjściowym Postgresa", () => {
    const range = parseTstzRange('["2026-11-02 07:00:00+00","2026-11-02 11:30:00+00")');
    expect(range.start.toISOString()).toBe("2026-11-02T07:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-11-02T11:30:00.000Z");
  });

  it("przesunięcie z minutami, ułamki sekund, bez cudzysłowów", () => {
    const range = parseTstzRange("[2026-11-02 08:00:00.123456+01:00,2026-11-02 12:30:00+01)");
    expect(range.start.toISOString()).toBe("2026-11-02T07:00:00.123Z");
    expect(range.end.toISOString()).toBe("2026-11-02T11:30:00.000Z");
  });

  it.each(["(2026-11-02 07:00:00+00,2026-11-02 08:00:00+00]", "empty", "[,2026-11-02 08:00:00+00)", "[2026-11-02 07:00:00,2026-11-02 08:00:00)"])(
    "odrzuca zakres inny niż [) z obiema granicami i strefą: %s",
    (raw) => {
      expect(() => parseTstzRange(raw)).toThrow();
    },
  );

  it("toTstzRange zapisuje zakres [) w UTC", () => {
    expect(toTstzRange(new Date("2026-11-02T07:00:00Z"), new Date("2026-11-02T11:30:00Z"))).toBe(
      "[2026-11-02T07:00:00.000Z,2026-11-02T11:30:00.000Z)",
    );
  });
});
