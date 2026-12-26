import { describe, expect, it } from "vitest";
import { explanationBadge, SEEN_THROUGH, seenThrough } from "@/lib/alerts/explanations";

describe("explanationBadge (D-054)", () => {
  it("otwarty bez wyjaśnienia: zachęta, z wyjaśnieniem: wyjaśnione, zamknięty: zamknięty", () => {
    expect(explanationBadge({ status: "open", body: null }).label).toBe("możesz wyjaśnić");
    expect(explanationBadge({ status: "open", body: "Paragon u mnie." }).tone).toBe("ok");
    expect(explanationBadge({ status: "closed", body: "Paragon u mnie." }).label).toBe("zamknięty");
  });
});

describe("seenThrough (D-061)", () => {
  const e = (raw: string) => ({ id: raw, userId: "u", author: "a", body: "b", createdAt: new Date(raw), updatedAt: new Date(raw), updatedAtRaw: raw, seen: false });
  it("najnowsza wersja jako surowy znacznik z bazy (mikrosekundy zostają); brak wyjaśnień: null", () => {
    expect(seenThrough([e("2026-11-21T10:00:00.123456+00:00"), e("2026-11-22T08:00:00.654321+00:00"), e("2026-11-20T08:00:00+00:00")])).toBe("2026-11-22T08:00:00.654321+00:00");
    expect(seenThrough([])).toBeNull();
    expect(SEEN_THROUGH.test("2026-11-22T08:00:00.654321+00:00")).toBe(true);
    expect(SEEN_THROUGH.test("2026-11-22'; drop table x;--")).toBe(false);
  });
});
