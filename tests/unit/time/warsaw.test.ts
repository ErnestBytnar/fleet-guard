import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  monthBounds,
  warsawMonth,
  warsawMonthStart,
  dayBounds,
  formatDayLabel,
  formatMoment,
  formatRange,
  formatTime,
  localToInstant,
  nextQuarterHour,
  warsawDate,
  warsawWallTime,
} from "@/lib/time";

// Macierz zmiany czasu z planu (§9) i promptu F4-1. Testy biegną w UTC (vitest.config.ts), więc wynik
// nie zależy od strefy maszyny: Europe/Warsaw pochodzi wyłącznie z lib/time.

function ok(date: string, time: string): Date {
  const result = localToInstant(date, time);
  if (!result.ok) throw new Error(`oczekiwano poprawnej chwili dla ${date} ${time}, jest: ${result.reason}`);
  return result.instant;
}

const HOUR = 3_600_000;

describe("localToInstant: czas lokalny Europe/Warsaw → chwila (UTC)", () => {
  it("zima: UTC+1, lato: UTC+2", () => {
    expect(ok("2026-11-07", "10:15").toISOString()).toBe("2026-11-07T09:15:00.000Z");
    expect(ok("2026-07-01", "10:15").toISOString()).toBe("2026-07-01T08:15:00.000Z");
  });

  it("24.10.2026 18:00 → 25.10.2026 18:00 trwa 25 h (zmiana na czas zimowy)", () => {
    const span = ok("2026-10-25", "18:00").getTime() - ok("2026-10-24", "18:00").getTime();
    expect(span).toBe(25 * HOUR);
  });

  it("27.03.2027 18:00 → 28.03.2027 18:00 trwa 23 h (zmiana na czas letni)", () => {
    const span = ok("2027-03-28", "18:00").getTime() - ok("2027-03-27", "18:00").getTime();
    expect(span).toBe(23 * HOUR);
  });

  it("28.03.2027 02:30 nie istnieje: odrzucone, a nie przesunięte na 03:30", () => {
    expect(localToInstant("2027-03-28", "02:30")).toEqual({ ok: false, reason: "nonexistent" });
    expect(localToInstant("2027-03-28", "02:00")).toEqual({ ok: false, reason: "nonexistent" });
    expect(localToInstant("2027-03-28", "02:59")).toEqual({ ok: false, reason: "nonexistent" });
  });

  it("granice przerwy wiosennej: 01:59 i 03:00 istnieją, dzieli je 1 minuta", () => {
    expect(ok("2027-03-28", "01:59").toISOString()).toBe("2027-03-28T00:59:00.000Z");
    expect(ok("2027-03-28", "03:00").toISOString()).toBe("2027-03-28T01:00:00.000Z");
  });

  it("25.10.2026 02:30 występuje dwa razy: odrzucone jako niejednoznaczne (D-031)", () => {
    expect(localToInstant("2026-10-25", "02:30")).toEqual({ ok: false, reason: "ambiguous" });
    expect(localToInstant("2026-10-25", "02:00")).toEqual({ ok: false, reason: "ambiguous" });
    expect(localToInstant("2026-10-25", "02:59")).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("granice jesiennej godziny: 01:59 (UTC+2) i 03:00 (UTC+1) jednoznaczne", () => {
    expect(ok("2026-10-25", "01:59").toISOString()).toBe("2026-10-24T23:59:00.000Z");
    expect(ok("2026-10-25", "03:00").toISOString()).toBe("2026-10-25T02:00:00.000Z");
  });

  it("dane z zadania: 06.11 18:00 → 09.11 08:00 (luka Octavii) to 62 h", () => {
    const span = ok("2026-11-09", "08:00").getTime() - ok("2026-11-06", "18:00").getTime();
    expect(span).toBe(62 * HOUR);
  });

  it.each([
    ["2026-02-30", "10:00"],
    ["2026-13-01", "10:00"],
    ["2026-1-01", "10:00"],
    ["2026-01-01", "24:00"],
    ["2026-01-01", "10:60"],
    ["2026-01-01", "1000"],
    ["2026-01-01T10:00", "10:00"],
    ["", ""],
  ])("niepoprawny format %s %s odrzucony", (date, time) => {
    expect(localToInstant(date, time)).toEqual({ ok: false, reason: "invalid" });
  });

  it("nie zależy od strefy procesu (Date bez strefy daje inny wynik)", () => {
    // Strażnik reguły „zakaz new Date('YYYY-MM-DD HH:mm') bez strefy”: w UTC taki zapis to 10:15 UTC, a nie Warszawa.
    expect(new Date("2026-11-07T10:15").toISOString()).toBe("2026-11-07T10:15:00.000Z");
    expect(ok("2026-11-07", "10:15").toISOString()).not.toBe("2026-11-07T10:15:00.000Z");
  });
});

describe("chwila → czas lokalny", () => {
  it("warsawDate i warsawWallTime", () => {
    const instant = new Date("2026-10-24T22:30:00Z"); // 25.10 00:30 czasu letniego
    expect(warsawDate(instant)).toBe("2026-10-25");
    expect(warsawWallTime(instant)).toEqual({ date: "2026-10-25", time: "00:30" });
  });

  it("obie 02:30 z 25.10.2026 wyświetlają się jako 02:30", () => {
    expect(formatTime(new Date("2026-10-25T00:30:00Z"))).toBe("02:30");
    expect(formatTime(new Date("2026-10-25T01:30:00Z"))).toBe("02:30");
  });
});

describe("doby i daty kalendarzowe", () => {
  it("dayBounds: doba 25 h i 23 h przy zmianie czasu, 24 h zwykle", () => {
    const len = (d: string) => {
      const [start, end] = dayBounds(d);
      return (end.getTime() - start.getTime()) / HOUR;
    };
    expect(len("2026-10-25")).toBe(25);
    expect(len("2027-03-28")).toBe(23);
    expect(len("2026-12-13")).toBe(24);
    expect(dayBounds("2026-12-13")[0].toISOString()).toBe("2026-12-12T23:00:00.000Z");
  });

  it("addDays przez koniec miesiąca, roku i zmianę czasu", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-10-24", 1)).toBe("2026-10-25");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2026-12-13", 7)).toBe("2026-12-20");
  });

  it("formatDayLabel: dziś, jutro, potem dzień tygodnia", () => {
    expect(formatDayLabel("2026-12-13", "2026-12-13")).toBe("Dziś");
    expect(formatDayLabel("2026-12-14", "2026-12-13")).toBe("Jutro");
    expect(formatDayLabel("2026-12-16", "2026-12-13")).toBe("śr. 16.12");
    expect(formatDayLabel("2026-11-07", "2026-12-13")).toBe("sob. 07.11");
  });
});

describe("formatRange", () => {
  const now = new Date("2026-12-13T09:00:00Z"); // niedziela 13.12, 10:00 w Warszawie

  it("w obrębie jednego dnia", () => {
    expect(formatRange(new Date("2026-12-13T13:00:00Z"), new Date("2026-12-13T15:30:00Z"), now)).toBe("dziś 14:00–16:30");
    expect(formatRange(new Date("2026-12-14T07:00:00Z"), new Date("2026-12-14T11:00:00Z"), now)).toBe("jutro 08:00–12:00");
  });

  it("kilka dni", () => {
    expect(formatRange(new Date("2026-12-14T07:00:00Z"), new Date("2026-12-16T15:00:00Z"), now)).toBe(
      "jutro 08:00 – śr. 16.12 16:00",
    );
  });

  it("koniec o północy pokazany jako 24:00 tego samego dnia", () => {
    expect(formatRange(new Date("2026-12-13T21:00:00Z"), new Date("2026-12-13T23:00:00Z"), now)).toBe("dziś 22:00–24:00");
  });
});

describe("formatMoment", () => {
  it("dziś, jutro, dalej dzień tygodnia z datą", () => {
    const now = new Date("2026-12-13T09:00:00Z");
    expect(formatMoment(new Date("2026-12-13T13:00:00Z"), now)).toBe("dziś 14:00");
    expect(formatMoment(new Date("2026-12-14T07:00:00Z"), now)).toBe("jutro 08:00");
    expect(formatMoment(new Date("2026-12-16T07:00:00Z"), now)).toBe("śr. 16.12 08:00");
  });
});

describe("nextQuarterHour", () => {
  it("zaokrągla w górę do pełnego kwadransa w czasie lokalnym", () => {
    expect(nextQuarterHour(new Date("2026-12-13T09:07:30Z"))).toEqual({ date: "2026-12-13", time: "10:15" });
    expect(nextQuarterHour(new Date("2026-12-13T09:15:00Z"))).toEqual({ date: "2026-12-13", time: "10:15" });
    expect(nextQuarterHour(new Date("2026-12-13T22:50:00Z"))).toEqual({ date: "2026-12-14", time: "00:00" });
  });
});

describe("miesiące w Europe/Warsaw", () => {
  it("granice miesiąca: północ czasu polskiego (zima i lato)", () => {
    expect(monthBounds("2026-11").map((d) => d.toISOString())).toEqual(["2026-10-31T23:00:00.000Z", "2026-11-30T23:00:00.000Z"]);
    expect(monthBounds("2026-07")[0].toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(monthBounds("2026-12")[1].toISOString()).toBe("2026-12-31T23:00:00.000Z");
    expect(() => monthBounds("2026-13")).toThrow();
  });
  it("miesiąc chwili i przesunięcie", () => {
    expect(warsawMonth(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12");
    expect(addMonths("2026-01", -3)).toBe("2025-10");
    expect(warsawMonthStart(new Date("2026-12-14T10:00:00Z"), -3).toISOString()).toBe("2026-08-31T22:00:00.000Z");
  });
});
