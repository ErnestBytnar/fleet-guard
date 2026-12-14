import { describe, expect, it } from "vitest";
import { peopleAround, peopleDuring, reservationPeople } from "@/lib/rules/people";
import type { ReservationFacts } from "@/lib/rules/types";

// Przegląd F8, ustalenie 2 (D-036): admin może utworzyć rezerwację na inną osobę i jeździć w jej okresie.
// Autor cudzej rezerwacji jest więc osobą powiązaną z alertem (nie zamknie go sam, Z-07). Autor = osoba z
// rezerwacji albo brak autora (dane z seeda, wpis właściciela bazy): bez dodatkowej osoby.

const CAR = "10000000-0000-4000-8000-000000000001";
const JAN = "20000000-0000-4000-8000-000000000001";
const EWA = "20000000-0000-4000-8000-000000000002";
const ADMIN = "20000000-0000-4000-8000-000000000009";

const r = (id: string, userId: string, createdBy: string | null, start: string, end: string): ReservationFacts => ({
  id,
  vehicleId: CAR,
  userId,
  createdBy,
  start: new Date(start),
  end: new Date(end),
  periodSetAt: new Date("2026-11-01T00:00:00Z"),
  status: "booked",
});

describe("autor cudzej rezerwacji jako osoba powiązana", () => {
  it("reservationPeople: osoba z rezerwacji i autor, gdy to ktoś inny", () => {
    expect(reservationPeople(r("a", JAN, ADMIN, "2026-11-10T08:00:00Z", "2026-11-10T10:00:00Z"), "rezerwacja auta w okresie alertu")).toEqual([
      { userId: JAN, basis: "rezerwacja auta w okresie alertu" },
      { userId: ADMIN, basis: "rezerwację utworzyła inna osoba" },
    ]);
  });

  it("reservationPeople: własna rezerwacja albo brak autora: tylko osoba z rezerwacji", () => {
    expect(reservationPeople(r("a", JAN, JAN, "2026-11-10T08:00:00Z", "2026-11-10T10:00:00Z"), "x")).toEqual([{ userId: JAN, basis: "x" }]);
    expect(reservationPeople(r("a", JAN, null, "2026-11-10T08:00:00Z", "2026-11-10T10:00:00Z"), "x")).toEqual([{ userId: JAN, basis: "x" }]);
  });

  it("peopleDuring (R-01, R-03): autor rezerwacji w okresie", () => {
    const people = peopleDuring([r("a", JAN, ADMIN, "2026-11-10T08:00:00Z", "2026-11-10T10:00:00Z")], CAR, new Date("2026-11-01T00:00:00Z"), new Date("2026-11-30T00:00:00Z"));
    expect(people.map((p) => p.userId)).toEqual([JAN, ADMIN]);
  });

  it("peopleAround (R-02, R-06, R-07): autor rezerwacji przed i po zdarzeniu", () => {
    const people = peopleAround(
      [r("a", JAN, ADMIN, "2026-11-10T08:00:00Z", "2026-11-10T10:00:00Z"), r("b", EWA, null, "2026-11-12T08:00:00Z", "2026-11-12T10:00:00Z")],
      CAR,
      new Date("2026-11-11T12:00:00Z"),
    );
    expect(people.map((p) => p.userId).sort()).toEqual([ADMIN, EWA, JAN].sort());
  });
});
