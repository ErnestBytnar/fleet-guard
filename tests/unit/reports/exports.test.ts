import { describe, expect, it } from "vitest";
import type { AlertRow } from "@/lib/alerts/queries";
import type { ReservationRow, TransactionRow } from "@/lib/fuel/queries";
import { alertsCsv, reservationsCsv, transactionsCsv } from "@/lib/reports/exports";

// Eksport raportów (wymaganie 9, Z-13): teksty z zewnątrz neutralizowane, liczby i daty bez apostrofu.
const lines = (csv: string) => csv.replace(/^﻿/, "").split("\r\n");

const tx: TransactionRow = {
  id: "60000000-0000-4000-8000-000000000002",
  occurredAt: new Date("2026-11-07T09:15:00Z"),
  cardLast4: "4417",
  station: '=HYPERLINK("http://zly.example";"Shell")',
  liters: 52,
  amountPln: -317.2,
  signature: "@SUM(1+1)",
  vehicle: { name: "Skoda Octavia", plate: "RZ 1234A" },
  reservationId: null,
  person: null,
};

describe("eksport raportów", () => {
  it("transakcje: formuła w stacji i podpisie neutralizowana, kwota ujemna jako liczba", () => {
    const [header, row] = lines(transactionsCsv([tx]));
    expect(header).toContain("Data i godzina;Auto;Nr rejestracyjny");
    expect(row).toBe(
      `2026-11-07 10:15;Skoda Octavia;RZ 1234A;4417;"'=HYPERLINK(""http://zly.example"";""Shell"")";52,00;-317,20;'@SUM(1+1);brak;;${tx.id}`,
    );
  });

  it("rezerwacje: cel i osoba z apostrofem, gdy zaczynają się od znaku formuły", () => {
    const r: ReservationRow = {
      id: "30000000-0000-4000-8000-000000000001",
      start: new Date("2026-11-02T07:00:00Z"),
      end: new Date("2026-11-02T11:30:00Z"),
      purpose: "@SUM(A1:A9)",
      status: "returned",
      vehicle: { name: "Skoda Octavia", plate: "RZ 1234A" },
      person: "+48 600 000 000",
    };
    expect(lines(reservationsCsv([r]))[1]).toBe(`2026-11-02 08:00;2026-11-02 12:30;Skoda Octavia;RZ 1234A;'+48 600 000 000;'@SUM(A1:A9);zwrócona;${r.id}`);
  });

  it("alerty: wyjaśnienie i komentarz jako tekst, osoby powiązane w jednej komórce", () => {
    const a: AlertRow = {
      id: "a0000000-0000-4000-8000-000000000001",
      ruleCode: "R-02",
      ruleVersion: 1,
      ruleParams: {},
      start: new Date("2026-11-07T09:15:00Z"),
      end: new Date("2026-11-07T09:16:00Z"),
      explanation: "Transakcja; poza rezerwacją",
      evidence: {},
      status: "closed",
      createdAt: new Date("2026-11-14T10:00:00Z"),
      closedAt: new Date("2026-11-15T10:00:00Z"),
      closeComment: "-Wyjaśnione z kierowcą",
      closedBy: "Admin",
      vehicle: { id: "10000000-0000-4000-8000-000000000001", name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice" },
      people: [
        { userId: "u1", basis: "x", name: "Tomasz R." },
        { userId: "u2", basis: "y", name: null },
      ],
    };
    const row = lines(alertsCsv([a]))[1]!;
    expect(row).toContain(`R-02;Tankowanie poza rezerwacją;1;Skoda Octavia;RZ 1234A;2026-11-07 10:15;2026-11-07 10:16;Zamknięty;`);
    expect(row).toContain(`;'-Wyjaśnione z kierowcą;"Transakcja; poza rezerwacją";Tomasz R., konto usunięte;${a.id}`);
  });
});
