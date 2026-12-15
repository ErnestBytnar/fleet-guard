import { describe, expect, it } from "vitest";
import { isStarted, PHASE_LABELS, phaseActions, reservationPhase } from "@/lib/reservations/status";

const start = new Date("2026-12-14T07:00:00Z");
const end = new Date("2026-12-14T11:00:00Z");
const minus = (ms: number) => new Date(start.getTime() - ms);

describe("reservationPhase", () => {
  it("booked: odbiór od 15 min przed początkiem do końca (jak check_out w bazie)", () => {
    expect(reservationPhase("booked", start, end, minus(15 * 60_000 + 1))).toBe("upcoming");
    expect(reservationPhase("booked", start, end, minus(15 * 60_000))).toBe("ready");
    expect(reservationPhase("booked", start, end, new Date("2026-12-14T10:59:59Z"))).toBe("ready");
    expect(reservationPhase("booked", start, end, end)).toBe("missed");
  });

  it("in_use: po końcu „po terminie”", () => {
    expect(reservationPhase("in_use", start, end, new Date("2026-12-14T09:00:00Z"))).toBe("in_use");
    expect(reservationPhase("in_use", start, end, end)).toBe("overdue");
  });

  it("zakończone stany bez akcji", () => {
    expect(phaseActions(reservationPhase("returned", start, end, end))).toEqual([]);
    expect(phaseActions(reservationPhase("cancelled", start, end, end))).toEqual([]);
  });

  it("D-039: zakończona, nieodebrana rezerwacja bez „Anuluj” (baza odmawia, FG012)", () => {
    expect(phaseActions(reservationPhase("booked", start, end, end))).toEqual([]);
    expect(phaseActions("missed")).toEqual([]);
  });

  it("D-041: rezerwacja zwolniona (anulowana w oknie 30 min albo zakończona) nie wygląda na aktywną i nie ma akcji", () => {
    const releasedAt = minus(10 * 60_000);
    const stubEnd = new Date(start.getTime() + 1000);
    expect(reservationPhase("booked", start, stubEnd, minus(5 * 60_000), releasedAt)).toBe("released");
    expect(phaseActions("released")).toEqual([]);
    expect(PHASE_LABELS.released).toBe("Zwolniona");
    expect(reservationPhase("booked", start, end, minus(5 * 60_000), null)).toBe("ready");
  });

  it("D-041: „rozpoczęta” od 30 min przed początkiem (jak baza: anulowanie wtedy zwalnia, nie anuluje)", () => {
    expect(isStarted(start, minus(30 * 60_000 + 1))).toBe(false);
    expect(isStarted(start, minus(30 * 60_000))).toBe(true);
    expect(isStarted(start, end)).toBe(true);
  });

  it("akcje: anulowanie tylko przed wydaniem, zwrot tylko po wydaniu", () => {
    expect(phaseActions("upcoming")).toEqual(["cancel"]);
    expect(phaseActions("ready")).toEqual(["check_out", "cancel"]);
    expect(phaseActions("in_use")).toEqual(["check_in"]);
    expect(phaseActions("overdue")).toEqual(["check_in"]);
  });
});
