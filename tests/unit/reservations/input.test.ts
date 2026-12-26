import { describe, expect, it } from "vitest";
import { dbErrorMessage, GENERIC_ERROR } from "@/lib/reservations/errors";
import { buildPeriod, composePurpose, lastPurposes, OdometerInput, ReservationInput } from "@/lib/reservations/input";

const VEHICLE = "10000000-0000-4000-8000-000000000001";
const now = new Date("2026-12-13T09:07:42Z"); // niedziela 13.12, 10:07:42 w Warszawie

function input(over: Partial<Record<string, string>>) {
  return ReservationInput.parse({ vehicleId: VEHICLE, start: "now", duration: "2h", purpose: "Klient", ...over });
}

function period(over: Partial<Record<string, string>>, at = now) {
  const result = buildPeriod(input(over), at);
  if (!result.ok) throw new Error(result.message);
  return { start: result.start.toISOString(), end: result.end.toISOString() };
}

function failure(over: Partial<Record<string, string>>, at = now) {
  const result = buildPeriod(input(over), at);
  if (result.ok) throw new Error("oczekiwano błędu");
  return result;
}

describe("ReservationInput", () => {
  it("cel (D-042): wybrane i „Inne” łączone przecinkiem, bez powtórzeń, wymagany, 3–80 znaków, razem ≤ 200", () => {
    const purpose = (selected: string[], other?: string) => composePurpose({ selected, otherOn: other !== undefined, other: other ?? "" });
    expect(purpose(["Klient w Tarnowie", "Oddział firmy"], "  szkolenie   w Krakowie ")).toEqual({
      ok: true, purpose: "Klient w Tarnowie, Oddział firmy, szkolenie w Krakowie", newPurpose: "szkolenie w Krakowie",
    });
    expect(purpose(["Oddział firmy"], "ODDZIAŁ FIRMY")).toMatchObject({ ok: true, purpose: "Oddział firmy" });
    expect(purpose([]).ok).toBe(false);
    expect(purpose(["Oddział firmy"], "  ").ok).toBe(false);
    expect(purpose([], "ab").ok).toBe(false);
    expect(purpose([], "x".repeat(81)).ok).toBe(false);
    expect(purpose([], "Klient, Tarnów").ok).toBe(false);
    expect(purpose(["a".repeat(80), "b".repeat(80), "c".repeat(80)]).ok).toBe(false);
  });

  it("cel (D-047): znaki formatujące Unicode odrzucone (zerowa szerokość, zmiana kierunku, miękki dywiz)", () => {
    const purpose = (other: string) => composePurpose({ selected: [], otherOn: true, other });
    for (const ch of ["\u200b", "\u202e", "\u2066", "\u00ad"]) {
      expect(purpose(`Klient${ch}w Tarnowie`), JSON.stringify(ch)).toEqual({ ok: false, message: "Inny cel: niedozwolone znaki." });
    }
    // BOM to w JS biały znak: normalizacja zamienia go na spację, zanim cel trafi do bazy.
    expect(purpose("Klient\ufeffw Tarnowie")).toMatchObject({ ok: true, purpose: "Klient w Tarnowie" });
  });

  it("auto: tylko identyfikator UUID", () => {
    expect(ReservationInput.safeParse({ vehicleId: "1; drop table", start: "now", duration: "2h", purpose: "x" }).success).toBe(false);
  });

  it("auto: każdy UUID z Postgresa, także bez wersji RFC (np. wpisany ręcznie w SQL)", () => {
    const pgUuid = "10000000-0000-0000-0000-000000000001";
    expect(ReservationInput.safeParse({ vehicleId: pgUuid, start: "now", duration: "2h", purpose: "x" }).success).toBe(true);
  });

  it("nieznany czas trwania odrzucony", () => {
    expect(ReservationInput.safeParse({ vehicleId: VEHICLE, start: "now", duration: "999h", purpose: "x" }).success).toBe(false);
  });
});

describe("buildPeriod", () => {
  it("„teraz” + 2 h: od bieżącej minuty", () => {
    expect(period({})).toEqual({ start: "2026-12-13T09:07:00.000Z", end: "2026-12-13T11:07:00.000Z" });
  });

  it("inny termin: czas lokalny zamieniony na UTC", () => {
    expect(period({ start: "later", startDate: "2026-12-14", startTime: "08:00", duration: "4h" })).toEqual({
      start: "2026-12-14T07:00:00.000Z",
      end: "2026-12-14T11:00:00.000Z",
    });
  });

  it("kilka dni: koniec podany datą i godziną", () => {
    expect(
      period({ start: "later", startDate: "2026-12-14", startTime: "08:00", duration: "custom", endDate: "2026-12-16", endTime: "17:00" }),
    ).toEqual({ start: "2026-12-14T07:00:00.000Z", end: "2026-12-16T16:00:00.000Z" });
  });

  it("czas trwania przez zmianę czasu to rzeczywiste godziny (01:00 + 2 h = 04:00 czasu letniego)", () => {
    const at = new Date("2027-03-20T12:00:00Z");
    expect(period({ start: "later", startDate: "2027-03-28", startTime: "01:00", duration: "2h" }, at)).toEqual({
      start: "2027-03-28T00:00:00.000Z",
      end: "2027-03-28T02:00:00.000Z",
    });
  });

  it("godzina nieistniejąca (28.03.2027 02:30) odrzucona z wyjaśnieniem", () => {
    const at = new Date("2027-03-20T12:00:00Z");
    const result = failure({ start: "later", startDate: "2027-03-28", startTime: "02:30" }, at);
    expect(result.field).toBe("start");
    expect(result.message).toContain("nie istnieje 28.03");
  });

  it("godzina powtórzona (25.10.2026 02:30) odrzucona, także jako koniec", () => {
    const at = new Date("2026-10-20T12:00:00Z");
    expect(failure({ start: "later", startDate: "2026-10-25", startTime: "02:30" }, at).message).toContain("dwa razy");
    const end = failure(
      { start: "later", startDate: "2026-10-24", startTime: "20:00", duration: "custom", endDate: "2026-10-25", endTime: "02:15" },
      at,
    );
    expect(end.field).toBe("duration");
    expect(end.message).toContain("godzinę końca");
  });

  it("początek ponad 15 min temu odrzucony; do 15 min przyjęty", () => {
    expect(failure({ start: "later", startDate: "2026-12-13", startTime: "09:50" }).message).toContain("w przeszłości");
    expect(period({ start: "later", startDate: "2026-12-13", startTime: "09:55" }).start).toBe("2026-12-13T08:55:00.000Z");
  });

  it("koniec przed początkiem, za krótko, za długo", () => {
    const later = { start: "later", startDate: "2026-12-14", startTime: "08:00", duration: "custom" };
    expect(failure({ ...later, endDate: "2026-12-14", endTime: "07:00" }).message).toBe("Koniec musi być po początku.");
    expect(failure({ ...later, endDate: "2026-12-14", endTime: "08:10" }).message).toContain("co najmniej 15 minut");
    expect(failure({ ...later, endDate: "2026-12-28", endTime: "08:01" }).message).toContain("najwyżej 14 dni");
    expect(period({ ...later, endDate: "2026-12-28", endTime: "08:00" }).end).toBe("2026-12-28T07:00:00.000Z");
  });

  it("14 dni lokalnych przez zmianę czasu (335 h) przyjęte, jak w bazie", () => {
    const at = new Date("2030-03-20T12:00:00Z");
    const result = period(
      { start: "later", startDate: "2030-03-24", startTime: "12:00", duration: "custom", endDate: "2030-04-07", endTime: "12:00" },
      at,
    );
    expect((Date.parse(result.end) - Date.parse(result.start)) / 3_600_000).toBe(335);
  });

  it("brak daty przy innym terminie", () => {
    expect(failure({ start: "later" }).message).toBe("Podaj datę i godzinę początku.");
  });
});

describe("OdometerInput", () => {
  it.each([
    ["45 170", 45170],
    ["45170", 45170],
    ["12 590,5", 12590.5],
    ["45 170", 45170],
    ["", null],
  ])("%s → %s", (raw, value) => {
    expect(OdometerInput.parse(raw)).toBe(value);
  });

  it.each(["-5", "45.17", "abc", "dużo", "12345678", "1e5"])("%s odrzucone z polskim komunikatem dla użytkownika", (raw) => {
    const result = OdometerInput.safeParse(raw);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Stan licznika: liczba km (np. 45 170).");
  });
});

describe("dbErrorMessage", () => {
  it("znane kody: stały komunikat; nieznane: ogólny, bez szczegółów", () => {
    expect(dbErrorMessage("FG021")).toContain("niższy niż ostatnio zapisany");
    expect(dbErrorMessage("FG021")).not.toMatch(/\d{3}/);
    expect(dbErrorMessage("XX000")).toBe(GENERIC_ERROR);
    expect(dbErrorMessage(undefined)).toBe(GENERIC_ERROR);
  });
});

describe("lastPurposes: „Jak ostatnio” (ulepszenie 5)", () => {
  const known = ["Klient", "Serwis", "Dostawa towaru"];
  it("cele z ostatniej rezerwacji, które są na liście (nazwa z listy, bez różnicy wielkości liter)", () => {
    expect(lastPurposes("Klient, dostawa towaru", known)).toEqual(["Klient", "Dostawa towaru"]);
  });
  it("cel ukryty przez admina albo spoza listy pominięty, duplikaty raz", () => {
    expect(lastPurposes("Klient, Prywatne sprawy, klient", known)).toEqual(["Klient"]);
    expect(lastPurposes("", known)).toEqual([]);
  });
});
