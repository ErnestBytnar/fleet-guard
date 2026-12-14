import { COVERAGE_TOLERANCE_MS } from "./coverage";
import { at, duration, idList, km, liters, spanPeriod } from "./format";
import { merge } from "./people";
import type { AlertDraft, RelatedPerson, ReservationFacts, Rule, RuleInput, UsageFacts } from "./types";

// R-09 „zwrot po czasie” (D-034, przegląd F5–F6 W-1): spóźniony zwrot nie wydłuża okresu rezerwacji, a zdarzenia
// z czasu, gdy auto było wydane, są przypisane do tej rezerwacji (do początku następnej, coverage.ts). Bez tej
// reguły prywatny przejazd, ładowanie albo tankowanie przy niezwróconym aucie nie dawałby alertu. Alert, gdy:
// - zwrot wpisano w systemie ponad 30 min po końcu rezerwacji (ta sama tolerancja co pokrycie);
// - auto nie ma zwrotu ponad 30 min po końcu rezerwacji w chwili sprawdzenia (osobny klucz: po zwrocie powstaje
//   drugi alert z pełnym czasem i zdarzeniami);
// - zwrot wpisała inna osoba niż ta z rezerwacji (admin_check_in), także o czasie: chwila zwrotu w systemie nie
//   musi być chwilą fizycznego zwrotu, a osoba, która go wpisała, jest powiązana (nie zamknie alertu, Z-07).
// Alert wymienia tankowania, przejazdy i ładowania auta od końca rezerwacji do zwrotu (albo do chwili sprawdzenia).
// W danych zadania wszystkie zwroty są o czasie: bez alertu. Fałszywe alarmy: przedłużony wyjazd służbowy bez
// przesunięcia rezerwacji, zwrot fizyczny o czasie i wpis w systemie później.

export const LATE_RETURN_TOLERANCE_MS = COVERAGE_TOLERANCE_MS;

const within = (t: Date, from: Date, to: Date) => t.getTime() >= from.getTime() && t.getTime() < to.getTime();

function eventsAfter(input: RuleInput, vehicleId: string, from: Date, to: Date) {
  return {
    transactions: input.fuelTransactions.filter((t) => t.vehicleId === vehicleId && within(t.occurredAt, from, to)),
    drives: input.teslaDrives.filter((d) => d.vehicleId === vehicleId && within(d.startedAt, from, to)),
    charges: input.teslaCharges.filter((c) => c.vehicleId === vehicleId && within(c.startedAt, from, to)),
  };
}

function eventsText(events: ReturnType<typeof eventsAfter>): string {
  const parts: string[] = [];
  const { transactions, drives, charges } = events;
  if (transactions.length > 0) {
    const total = transactions.reduce((s, t) => s + t.liters, 0);
    parts.push(`tankowania kartą: ${transactions.length} (${liters(total)}; ${idList(transactions.map((t) => t.id))})`);
  }
  if (drives.length > 0) {
    const total = drives.reduce((s, d) => s + d.distanceKm, 0);
    parts.push(`przejazdy: ${drives.length} (${km(total)}; ${idList(drives.map((d) => d.id))})`);
  }
  if (charges.length > 0) parts.push(`ładowania: ${charges.length} (${idList(charges.map((c) => c.id))})`);
  return parts.length > 0
    ? `Po końcu rezerwacji: ${parts.join("; ")}.`
    : "Po końcu rezerwacji nie ma tankowań, przejazdów ani ładowań tego auta.";
}

function check(input: RuleInput, usage: UsageFacts, reservation: ReservationFacts): AlertDraft | null {
  const due = reservation.end;
  const returned = usage.checkedInAt;
  const until = returned ?? input.asOf;
  const lateMs = Math.max(0, until.getTime() - due.getTime());
  const late = lateMs > LATE_RETURN_TOLERANCE_MS;
  const byOther = returned !== null && usage.checkedInBy !== null && usage.checkedInBy !== reservation.userId;
  if (!late && !byOther) return null;

  const events = eventsAfter(input, usage.vehicleId, due, until); // pusto, gdy zwrot przed końcem okresu
  const head = `Auto wydane ${at(usage.checkedOutAt)} w rezerwacji ${reservation.id} (koniec rezerwacji ${at(due)}, użycie ${usage.id})`;
  const status =
    returned === null
      ? `nie ma zwrotu w systemie w chwili sprawdzenia ${at(until)}, ${duration(lateMs)} po końcu rezerwacji.`
      : lateMs > 0
        ? `zwrócono w systemie ${at(returned)}, ${duration(lateMs)} po końcu rezerwacji.`
        : `zwrócono w systemie ${at(returned)}.`;
  const other = byOther
    ? " Zwrot wpisała inna osoba niż ta z rezerwacji (np. administrator); chwila wpisu nie musi być chwilą fizycznego zwrotu, powód jest zapisany przy użyciu."
    : "";
  const tolerance = late
    ? ` Tolerancja to ${duration(LATE_RETURN_TOLERANCE_MS)}. Do początku następnej rezerwacji auta zdarzenia z tego czasu są przypisane do tej rezerwacji, bo auto było wydane.`
    : "";

  const people: RelatedPerson[] = [
    {
      userId: reservation.userId,
      basis: !late
        ? "rezerwacja, której zwrot wpisała inna osoba"
        : returned === null
          ? "rezerwacja z autem bez zwrotu po czasie"
          : "rezerwacja z autem zwróconym po czasie",
    },
  ];
  if (byOther) people.push({ userId: usage.checkedInBy!, basis: "zwrot auta wpisany w systemie" });

  return {
    ruleCode: "R-09",
    vehicleId: usage.vehicleId,
    period: late ? spanPeriod(due, until) : spanPeriod(usage.checkedOutAt, until),
    explanation:
      `${head} ${status}${other} ${eventsText(events)}${tolerance} Możliwe wyjaśnienia: przedłużony wyjazd bez ` +
      "przesunięcia rezerwacji, zwrot fizyczny o czasie i późniejszy wpis w systemie.",
    evidence: {
      usage_ids: [usage.id],
      reservation_ids: [reservation.id],
      transaction_ids: events.transactions.map((t) => t.id),
      drive_ids: events.drives.map((d) => d.id),
      charge_ids: events.charges.map((c) => c.id),
      minutes_late: Math.floor(lateMs / 60_000),
      returned_by_other: byOther,
      not_returned: returned === null,
    },
    dedupeKey: returned === null ? `R-09:${usage.id}:bez-zwrotu` : `R-09:${usage.id}`,
    people: merge(people),
  };
}

export const lateReturn: Rule = {
  code: "R-09",
  title: "Zwrot auta po czasie albo wpisany przez inną osobę",
  run(input) {
    const byId = new Map(input.reservations.map((r) => [r.id, r]));
    return input.usages.flatMap((usage) => {
      const reservation = byId.get(usage.reservationId);
      const alert = reservation && reservation.status !== "cancelled" ? check(input, usage, reservation) : null;
      return alert ? [alert] : [];
    });
  },
};
