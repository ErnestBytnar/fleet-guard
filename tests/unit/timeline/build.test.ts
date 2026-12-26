import { describe, expect, it } from "vitest";
import { buildTimeline, parseTimelinePeriod, timelineHref, type TimelineInput } from "@/lib/timeline/build";
import { at, OCTAVIA, TASK_INPUT, TESLA } from "../../golden/task-data";

// Oś czasu na danych zadania: te same zdarzenia poza rezerwacją i ta sama luka licznika co reguły (golden).
function input(vehicleId: string, from = at("2026-11-01", "00:00"), to = at("2026-12-01", "00:00")): TimelineInput {
  const reservations = TASK_INPUT.reservations.filter((r) => r.vehicleId === vehicleId);
  const ids = new Set(reservations.map((r) => r.id));
  const usages = TASK_INPUT.usages.filter((u) => ids.has(u.reservationId));
  const valid = (u: (typeof usages)[number]) => u.readings.filter((r) => !r.voided).sort((a, b) => a.readAt.getTime() - b.readAt.getTime());
  return {
    vehicleId,
    from,
    to,
    reservations: reservations.map((r) => ({ id: r.id, start: r.start, end: r.end, periodSetAt: r.periodSetAt, status: r.status, person: `Osoba ${r.userId.slice(-2)}` })),
    usages: usages.map((u) => ({
      id: u.id,
      reservationId: u.reservationId,
      checkedOutAt: u.checkedOutAt,
      checkedInAt: u.checkedInAt,
      outKm: valid(u)[0]?.km ?? null,
      inKm: u.checkedInAt ? (valid(u).at(-1)?.km ?? null) : null,
      returnedByOther: false,
    })),
    fuel: TASK_INPUT.fuelTransactions.filter((t) => t.vehicleId === vehicleId),
    drives: TASK_INPUT.teslaDrives.filter((d) => d.vehicleId === vehicleId),
    charges: TASK_INPUT.teslaCharges.filter((c) => c.vehicleId === vehicleId),
    alerts: [],
    audit: [],
    gapToleranceKm: 5,
  };
}

describe("oś czasu auta (D-053)", () => {
  it("Octavia: luka licznika 330 km przy wydaniu 09.11 (jak R-04)", () => {
    const gaps = buildTimeline(input(OCTAVIA)).filter((e) => e.gap);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.at).toEqual(at("2026-11-09", "08:00"));
    expect(gaps[0]!.detail).toContain("+330 km");
  });

  it("Octavia: tankowania poza rezerwacją 07.11 10:15 i 13.11 21:10 (jak R-02), pozostałe w rezerwacji", () => {
    const fuel = buildTimeline(input(OCTAVIA)).filter((e) => e.source === "fuel");
    expect(fuel.filter((e) => e.outside).map((e) => e.at)).toEqual([at("2026-11-07", "10:15"), at("2026-11-13", "21:10")]);
    expect(fuel.filter((e) => !e.outside).length).toBeGreaterThan(0);
  });

  it("Tesla: dwa przejazdy poza rezerwacją (jak R-06) i ładowanie poza firmą bez rezerwacji (jak R-07)", () => {
    const events = buildTimeline(input(TESLA));
    expect(events.filter((e) => e.title === "Przejazd Tesli" && e.outside)).toHaveLength(2);
    expect(events.filter((e) => e.title === "Ładowanie Tesli" && e.outside)).toHaveLength(1);
  });

  it("zdarzenia posortowane po czasie; okres przycina zdarzenia, rezerwacje nachodzące zostają", () => {
    const all = buildTimeline(input(OCTAVIA));
    for (let i = 1; i < all.length; i += 1) expect(all[i]!.at.getTime()).toBeGreaterThanOrEqual(all[i - 1]!.at.getTime());
    const week = buildTimeline(input(OCTAVIA, at("2026-11-09", "00:00"), at("2026-11-10", "00:00")));
    expect(week.every((e) => e.source === "reservation" || (e.at >= at("2026-11-09", "00:00") && e.at < at("2026-11-10", "00:00")))).toBe(true);
    expect(week.some((e) => e.gap)).toBe(true);
  });

  it("alert i wpis dziennika na osi z linkiem do alertu", () => {
    const base = input(OCTAVIA);
    const events = buildTimeline({
      ...base,
      alerts: [{ id: "a1", ruleCode: "R-04", title: "Luka licznika między użyciami", start: at("2026-11-06", "18:00"), end: at("2026-11-09", "08:00"), status: "open" }],
      audit: [{ id: "1", occurredAt: at("2026-11-10", "12:00"), table: "odometer_readings", operation: "UPDATE", actor: "Admin" }],
    });
    expect(events.find((e) => e.source === "alert")?.href).toBe("/alerty/a1");
    expect(events.find((e) => e.source === "audit")?.title).toBe("Dziennik: zmiana (odczyt licznika)");
  });
});

describe("okres osi czasu", () => {
  it("domyślnie bieżący miesiąc; od–do włącznie, najwyżej 92 dni; daty poprawne", () => {
    expect(parseTimelinePeriod(undefined, undefined, "2026-12-26")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(parseTimelinePeriod("2026-10-01", "2026-12-31", "2026-12-26")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(parseTimelinePeriod("2026-09-30", "2026-12-31", "2026-12-26")).toBeNull(); // 93 dni
    expect(parseTimelinePeriod("2026-11-10", "2026-11-09", "2026-12-26")).toBeNull();
    expect(parseTimelinePeriod("2026-02-30", "2026-03-01", "2026-12-26")).toBeNull();
    expect(parseTimelinePeriod("2026-11-09", "2026-11-09", "2026-12-26")).toEqual({ from: "2026-11-09", to: "2026-11-09" });
  });
});

describe("link z alertu do osi czasu", () => {
  it("okres alertu ±1 dzień, przycięty do 92 dni", () => {
    expect(timelineHref("v1", at("2026-11-06", "18:00"), at("2026-11-09", "08:00"))).toBe("/auta/v1/os-czasu?od=2026-11-05&do=2026-11-10");
    expect(timelineHref("v1", at("2026-01-01", "10:00"), at("2026-11-09", "08:00"))).toBe("/auta/v1/os-czasu?od=2026-08-11&do=2026-11-10");
  });
});
