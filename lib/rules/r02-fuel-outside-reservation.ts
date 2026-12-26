import { coveringReservations } from "./coverage";
import { at, liters, pln, pointPeriod } from "./format";
import { peopleAround } from "./people";
import type { AlertDraft, Rule } from "./types";

// R-02 (analiza §4): transakcja kartą paliwową dalej niż 30 min od rezerwacji auta. Rezerwację ustawioną po
// transakcji (period_set_at) pomijamy: nie „przykryje” zdarzenia po fakcie (D-032, Z-06). Jeden alert na transakcję.
// W danych zadania: 07.11 10:15 (Shell Kraków, weekend) i 13.11 21:10 (9 h po zwrocie). Bez alertu: 10.11 07:50
// (10 min przed rezerwacją: tankowanie przed wyjazdem), 03.11 08:10 i 12.11 15:30 (w trakcie rezerwacji).
// Fałszywe alarmy: wyjazd bez wpisu w systemie, czas księgowania zamiast czasu tankowania.

export const fuelOutsideReservation: Rule = {
  code: "R-02",
  title: "Tankowanie poza rezerwacją",
  params: [],
  run({ vehicles, reservations, fuelTransactions }) {
    const alerts: AlertDraft[] = [];
    for (const tx of fuelTransactions) {
      if (coveringReservations(reservations, tx.vehicleId, tx.occurredAt).length > 0) continue;
      const vehicle = vehicles.find((v) => v.id === tx.vehicleId);
      const name = vehicle ? `${vehicle.name} (${vehicle.plate})` : "auta";
      alerts.push({
        ruleCode: "R-02",
        vehicleId: tx.vehicleId,
        period: pointPeriod(tx.occurredAt),
        explanation:
          `Transakcja kartą …${tx.cardLast4} ${at(tx.occurredAt)}, ${tx.station}, ${liters(tx.liters)}, ${pln(tx.amountPln)} ` +
          `(transakcja ${tx.id}) nie mieści się w żadnej rezerwacji auta ${name} z tolerancją ±30 min. ` +
          "Rezerwacja ustawiona po transakcji jej nie pokrywa. Podpis na paragonie nie identyfikuje osoby. " +
          "Możliwe wyjaśnienia: wyjazd bez wpisu w systemie, tankowanie innego pojazdu, czas księgowania zamiast czasu tankowania.",
        evidence: {
          card_last4: tx.cardLast4,
          liters: tx.liters,
          amount_pln: tx.amountPln,
          transaction_ids: [tx.id],
        },
        dedupeKey: `R-02:${tx.id}`,
        people: peopleAround(reservations, tx.vehicleId, tx.occurredAt),
      });
    }
    return alerts;
  },
};
