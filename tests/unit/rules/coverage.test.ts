import { describe, expect, it } from "vitest";
import { coveringReservations, coversEvent, type CoverageReservation } from "@/lib/rules/coverage";
import { evaluate } from "@/lib/rules/registry";
import { localToInstant } from "@/lib/time";
import { facts } from "./facts";

// D-032 (W3): tolerancja ±30 min dotyczy okresu rezerwacji; pokrycie wymaga period_set_at wcześniejszego niż zdarzenie.
// Arkusz zadania nie podaje chwili utworzenia rezerwacji: przyjmujemy, że każda powstała dzień przed początkiem [Z].

const OCTAVIA = "10000000-0000-4000-8000-000000000001";

function at(date: string, time: string): Date {
  const r = localToInstant(date, time);
  if (!r.ok) throw new Error("zła data w teście");
  return r.instant;
}

function res(n: number, date: string, from: string, to: string, extra: Partial<CoverageReservation> = {}): CoverageReservation {
  const start = at(date, from);
  return {
    id: `r${n}`,
    vehicleId: OCTAVIA,
    start,
    end: at(date, to),
    periodSetAt: new Date(start.getTime() - 24 * 3_600_000),
    status: "returned",
    ...extra,
  };
}

const sheet = [
  res(1, "2026-11-02", "08:00", "12:30"),
  res(2, "2026-11-03", "08:00", "16:00"),
  res(3, "2026-11-05", "09:00", "11:00"),
  res(4, "2026-11-06", "12:00", "18:00"),
  res(5, "2026-11-09", "08:00", "13:00"),
  res(6, "2026-11-10", "08:00", "17:00"),
  res(7, "2026-11-12", "08:00", "16:00"),
  res(8, "2026-11-13", "10:00", "12:00"),
];

const covering = (date: string, time: string) => coveringReservations(sheet, OCTAVIA, at(date, time)).map((r) => r.id);

describe("pokrycie zdarzenia rezerwacją (D-032)", () => {
  it("10.11 07:50 (35 l, 10 min przed rezerwacją 08:00): pokryte, bez alertu (analiza §4)", () => {
    expect(covering("2026-11-10", "07:50")).toEqual(["r6"]);
  });

  it("transakcje z zadania: pokryte w trakcie, niepokryte 07.11 10:15 i 13.11 21:10", () => {
    expect(covering("2026-11-03", "08:10")).toEqual(["r2"]);
    expect(covering("2026-11-12", "15:30")).toEqual(["r7"]);
    expect(covering("2026-11-07", "10:15")).toEqual([]);
    expect(covering("2026-11-13", "21:10")).toEqual([]);
  });

  it("10.11 07:50 nie byłoby pokryte, gdyby rezerwację utworzono po tankowaniu (07:55)", () => {
    const late = res(6, "2026-11-10", "08:00", "17:00", { periodSetAt: at("2026-11-10", "07:55") });
    expect(coversEvent(late, OCTAVIA, at("2026-11-10", "07:50"))).toBe(false);
  });

  it("W3: tankowanie 10:00, rezerwacja 10:05–12:00 dopisana o 10:20 (w tolerancji wstecz) nie pokrywa", () => {
    const cover = res(9, "2026-11-20", "10:05", "12:00", { periodSetAt: at("2026-11-20", "10:20"), status: "booked" });
    expect(coversEvent(cover, OCTAVIA, at("2026-11-20", "10:00"))).toBe(false);
    expect(coversEvent(cover, OCTAVIA, at("2026-11-20", "10:30"))).toBe(true); // późniejsze zdarzenia już tak
  });

  it("period_set_at równe chwili zdarzenia: bez pokrycia (ściśle wcześniej)", () => {
    const r = res(10, "2026-11-20", "08:00", "12:00", { periodSetAt: at("2026-11-20", "09:00") });
    expect(coversEvent(r, OCTAVIA, at("2026-11-20", "09:00"))).toBe(false);
  });

  it("granice tolerancji: od 30 min przed początkiem do 30 min po końcu (koniec wyłącznie)", () => {
    const r = res(11, "2026-11-20", "08:00", "12:00");
    expect(coversEvent(r, OCTAVIA, at("2026-11-20", "07:30"))).toBe(true);
    expect(coversEvent(r, OCTAVIA, at("2026-11-20", "07:29"))).toBe(false);
    expect(coversEvent(r, OCTAVIA, at("2026-11-20", "12:29"))).toBe(true);
    expect(coversEvent(r, OCTAVIA, at("2026-11-20", "12:30"))).toBe(false);
  });

  it("anulowana rezerwacja i inne auto nie pokrywają", () => {
    expect(coversEvent(res(12, "2026-11-20", "08:00", "12:00", { status: "cancelled" }), OCTAVIA, at("2026-11-20", "09:00"))).toBe(false);
    expect(coversEvent(res(13, "2026-11-20", "08:00", "12:00"), "inne-auto", at("2026-11-20", "09:00"))).toBe(false);
  });
});

// SECURITY.md I3: spóźniony zwrot nie wydłuża okresu rezerwacji, więc pokrycie łączy okres z rzeczywistym
// przedziałem użycia (wydanie–zwrot; auto niezwrócone: do teraz). Inaczej tankowanie osoby, która ma auto po
// końcu okresu, wyglądałoby na tankowanie bez rezerwacji.
describe("pokrycie a rzeczywisty przedział użycia (I3)", () => {
  const base = res(1, "2026-11-02", "08:00", "12:00");
  const usage = (checkedIn: Date | null) => ({
    id: "u1",
    reservationId: "r1",
    vehicleId: OCTAVIA,
    checkedOutAt: at("2026-11-02", "08:00"),
    checkedInAt: checkedIn,
    checkedInBy: null,
    readings: [],
  });
  const tx = (time: string) => ({ id: `t-${time}`, vehicleId: OCTAVIA, cardLast4: "4417", occurredAt: at("2026-11-02", time), station: "Orlen", liters: 30, amountPln: 180 });
  const input = (reservations: CoverageReservation[], usages: ReturnType<typeof usage>[], time: string) =>
    facts({
      vehicles: [{ id: OCTAVIA, name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice", tankCapacityL: 50, fuelNormL100km: 6.5 }],
      cards: [{ vehicleId: OCTAVIA, last4: "4417", active: true }],
      reservations: reservations.map((r) => ({ ...r, userId: "jan" })),
      usages,
      fuelTransactions: [tx(time)],
    });
  const r02 = (i: ReturnType<typeof input>) => evaluate(i).filter((a) => a.ruleCode === "R-02");

  it("spóźniony zwrot 14:00: tankowanie 13:30 pokryte (bez R-02)", () => {
    expect(r02(input([base], [usage(at("2026-11-02", "14:00"))], "13:30"))).toEqual([]);
  });
  it("auto niezwrócone (w użyciu po końcu okresu): tankowanie 3 h po końcu pokryte", () => {
    expect(r02(input([{ ...base, status: "in_use" }], [usage(null)], "15:00"))).toEqual([]);
  });
  it("zwrot o czasie: tankowanie 13:30 nadal poza rezerwacją (R-02)", () => {
    expect(r02(input([base], [usage(at("2026-11-02", "12:00"))], "13:30"))).toHaveLength(1);
  });
  it("rezerwacja ustawiona po zdarzeniu nie pokrywa go także przez przedział użycia (D-032)", () => {
    const late = { ...base, periodSetAt: at("2026-11-02", "13:45") };
    expect(r02(input([late], [usage(at("2026-11-02", "14:00"))], "13:30"))).toHaveLength(1);
  });

  // Przegląd F5–F6, W-1: przedział użycia pokrywa zdarzenia najwyżej do początku następnej rezerwacji auta, inaczej
  // auto niezwrócone w systemie „przykrywa” wszystko do zwrotu.
  const next = res(2, "2026-11-02", "16:00", "18:00", { status: "booked" });
  it("auto niezwrócone: tankowanie po początku następnej rezerwacji (i poza jej okresem) nie jest pokryte (R-02)", () => {
    expect(r02(input([{ ...base, status: "in_use" }, next], [usage(null)], "19:00"))).toHaveLength(1);
  });
  it("auto niezwrócone: przed początkiem następnej rezerwacji nadal pokryte", () => {
    expect(r02(input([{ ...base, status: "in_use" }, next], [usage(null)], "15:00"))).toEqual([]);
  });
  it("spóźniony zwrot po początku następnej rezerwacji: pokrycie przedziałem użycia kończy się na jej początku", () => {
    const early = res(3, "2026-11-02", "13:00", "13:15", { status: "cancelled" });
    const nextAt13 = res(4, "2026-11-02", "13:00", "13:15", { status: "booked" });
    const returnedLate = usage(at("2026-11-02", "16:00"));
    expect(r02(input([base, early], [returnedLate], "14:00"))).toEqual([]); // anulowana nie ogranicza
    expect(r02(input([base, nextAt13], [returnedLate], "14:00"))).toHaveLength(1);
  });
  it("okres następnej rezerwacji nie pokrywa zdarzeń, gdy auto jest jeszcze wydane w poprzedniej (FG014)", () => {
    const nextAt13 = res(4, "2026-11-02", "13:00", "15:00", { status: "booked" });
    const returnedLate = usage(at("2026-11-02", "14:00"));
    expect(r02(input([base, nextAt13], [returnedLate], "13:30"))).toHaveLength(1); // auto u Jana: ani Jan, ani Ewa
    expect(r02(input([base, nextAt13], [returnedLate], "14:20"))).toEqual([]); // po zwrocie: okres Ewy
    expect(r02(input([base, nextAt13], [returnedLate], "12:40"))).toEqual([]); // przed 13:00: przedział użycia Jana
  });
});
