import { describe, expect, it } from "vitest";
import { phaseActions, reservationPhase } from "@/lib/reservations/status";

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

  it("akcje: anulowanie tylko przed wydaniem, zwrot tylko po wydaniu", () => {
    expect(phaseActions("upcoming")).toEqual(["cancel"]);
    expect(phaseActions("ready")).toEqual(["check_out", "cancel"]);
    expect(phaseActions("in_use")).toEqual(["check_in"]);
    expect(phaseActions("overdue")).toEqual(["check_in"]);
  });
});
