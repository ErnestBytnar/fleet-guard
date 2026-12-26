import { coveringReservations } from "./coverage";
import { at, liters, pln, pointPeriod } from "./format";
import { merge, peopleAround, reservationPeople } from "./people";
import type { AlertDraft, RelatedPerson, Rule } from "./types";

// R-08 (analiza §4): karta z transakcji nie jest aktywną kartą auta, na które operator zapisał transakcję
// (nieznana albo przypisana do innego auta). Import takie wiersze przyjmuje (podejrzane, nie błędne, D-013), a reguła
// tworzy alert. W danych zadania: brak (karta …4417 należy do Octavii). Fałszywe alarmy: wymiana karty bez
// aktualizacji w systemie, błąd w pliku operatora.

export const cardVehicleMismatch: Rule = {
  code: "R-08",
  title: "Karta paliwowa niezgodna z autem",
  params: [],
  run({ vehicles, cards, reservations, fuelTransactions }) {
    const alerts: AlertDraft[] = [];
    for (const tx of fuelTransactions) {
      if (cards.some((c) => c.active && c.vehicleId === tx.vehicleId && c.last4 === tx.cardLast4)) continue;
      const vehicle = vehicles.find((v) => v.id === tx.vehicleId);
      const owners = cards
        .filter((c) => c.last4 === tx.cardLast4 && c.vehicleId !== tx.vehicleId)
        .map((c) => vehicles.find((v) => v.id === c.vehicleId))
        .filter((v) => v !== undefined)
        .map((v) => `${v.name} (${v.plate})`);
      const inactiveOwn = cards.some((c) => !c.active && c.vehicleId === tx.vehicleId && c.last4 === tx.cardLast4);
      const card = inactiveOwn
        ? "jest kartą tego auta, ale wyłączoną"
        : owners.length > 0
          ? `jest przypisana do auta ${owners.join(", ")}`
          : "nie jest przypisana do żadnego auta";
      const covering = coveringReservations(reservations, tx.vehicleId, tx.occurredAt);
      const people: RelatedPerson[] = covering.length
        ? merge(covering.flatMap((r) => reservationPeople(r, "rezerwacja obejmująca transakcję")))
        : peopleAround(reservations, tx.vehicleId, tx.occurredAt);
      alerts.push({
        ruleCode: "R-08",
        vehicleId: tx.vehicleId,
        period: pointPeriod(tx.occurredAt),
        explanation:
          `Transakcja ${at(tx.occurredAt)}, ${tx.station}, ${liters(tx.liters)}, ${pln(tx.amountPln)} (transakcja ${tx.id}) ` +
          `jest zapisana na auto ${vehicle ? `${vehicle.name} (${vehicle.plate})` : tx.vehicleId}, a karta …${tx.cardLast4} ${card}. ` +
          "Możliwe wyjaśnienia: wymiana karty bez aktualizacji w systemie, błąd w pliku operatora, tankowanie innego auta.",
        evidence: { card_last4: tx.cardLast4, transaction_ids: [tx.id] },
        dedupeKey: `R-08:${tx.id}`,
        people,
      });
    }
    return alerts;
  },
};
