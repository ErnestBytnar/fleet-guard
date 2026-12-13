import { describe, expect, it } from "vitest";
import { conflicts, dayBlocks, dayPosition, vehicleNow, type Busy } from "@/lib/reservations/availability";
import { dayBounds } from "@/lib/time";

const A = "car-a";
const B = "car-b";
const at = (iso: string) => new Date(iso);
const busy = (vehicleId: string, start: string, end: string): Busy => ({ vehicleId, start: at(start), end: at(end) });

describe("vehicleNow", () => {
  const list = [
    busy(A, "2026-12-13T08:00:00Z", "2026-12-13T10:00:00Z"),
    busy(A, "2026-12-13T10:00:00Z", "2026-12-13T12:00:00Z"), // styka się z poprzednią
    busy(A, "2026-12-13T15:00:00Z", "2026-12-13T16:00:00Z"),
    busy(B, "2026-12-14T08:00:00Z", "2026-12-14T09:00:00Z"),
  ];

  it("zajęte teraz: do końca ciągu stykających się rezerwacji", () => {
    expect(vehicleNow(list, A, at("2026-12-13T09:00:00Z"))).toEqual({ kind: "busy_until", until: at("2026-12-13T12:00:00Z") });
  });

  it("koniec rezerwacji nie należy do niej ([) )", () => {
    expect(vehicleNow(list, A, at("2026-12-13T12:00:00Z"))).toEqual({ kind: "free_until", until: at("2026-12-13T15:00:00Z") });
  });

  it("wolne bez kolejnych rezerwacji; inne auto nie wpływa", () => {
    expect(vehicleNow(list, A, at("2026-12-13T17:00:00Z"))).toEqual({ kind: "free" });
    expect(vehicleNow(list, "car-c", at("2026-12-13T09:00:00Z"))).toEqual({ kind: "free" });
  });
});

describe("conflicts", () => {
  const list = [busy(A, "2026-12-13T08:00:00Z", "2026-12-13T10:00:00Z")];
  it("nakładanie [): styk końca z początkiem to nie kolizja", () => {
    expect(conflicts(list, A, at("2026-12-13T10:00:00Z"), at("2026-12-13T11:00:00Z"))).toEqual([]);
    expect(conflicts(list, A, at("2026-12-13T07:00:00Z"), at("2026-12-13T08:00:00Z"))).toEqual([]);
    expect(conflicts(list, A, at("2026-12-13T09:59:00Z"), at("2026-12-13T11:00:00Z"))).toHaveLength(1);
    expect(conflicts(list, B, at("2026-12-13T09:00:00Z"), at("2026-12-13T11:00:00Z"))).toEqual([]);
  });
});

describe("dayBlocks: oś doby w dniu zmiany czasu", () => {
  it("25.10.2026 (25 h): 12:00–13:00 czasu zimowego zaczyna się po 13/25 doby", () => {
    const [start, end] = dayBounds("2026-10-25");
    const blocks = dayBlocks([busy(A, "2026-10-25T11:00:00Z", "2026-10-25T12:00:00Z")], A, start, end);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.left).toBeCloseTo((13 / 25) * 100, 6);
    expect(blocks[0]?.width).toBeCloseTo((1 / 25) * 100, 6);
  });

  it("28.03.2027 (23 h): 12:00 czasu letniego to 11/23 doby", () => {
    const [start, end] = dayBounds("2027-03-28");
    expect(dayPosition(at("2027-03-28T10:00:00Z"), start, end)).toBeCloseTo((11 / 23) * 100, 6);
  });

  it("rezerwacja kilkudniowa przycięta do doby", () => {
    const [start, end] = dayBounds("2026-12-14");
    const blocks = dayBlocks([busy(A, "2026-12-13T08:00:00Z", "2026-12-15T08:00:00Z")], A, start, end);
    expect(blocks[0]).toMatchObject({ left: 0, width: 100, clippedStart: true, clippedEnd: true });
  });

  it("dayPosition poza dobą: null", () => {
    const [start, end] = dayBounds("2026-12-14");
    expect(dayPosition(end, start, end)).toBeNull();
  });
});
