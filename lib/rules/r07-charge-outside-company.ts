import { coveringReservations } from "./coverage";
import { at, kwh, pln, pointPeriod } from "./format";
import { peopleAround } from "./people";
import type { AlertDraft, Rule, TeslaChargeFacts } from "./types";

// R-07 (analiza §4, wymaganie Tessie): ładowanie Tesli na ładowarce innej niż firmowa, dalej niż 30 min od
// rezerwacji (D-032 jak w R-02). Ładowarka firmowa nigdy nie tworzy alertu. W danych zadania: 17.11 22:20
// Supercharger (38 kWh, 95 zł). Bez alertu: 16.11 15:10 ładowarka firmowa, 10 min po końcu rezerwacji.

const CHARGER: Record<TeslaChargeFacts["chargerType"], string> = {
  company: "firmowa",
  supercharger: "Supercharger",
  other: "inna niż firmowa",
};

export const chargeOutsideCompany: Rule = {
  code: "R-07",
  title: "Ładowanie Tesli poza firmą bez rezerwacji",
  params: [],
  run({ reservations, teslaCharges }) {
    const alerts: AlertDraft[] = [];
    for (const charge of teslaCharges) {
      if (charge.chargerType === "company") continue;
      if (coveringReservations(reservations, charge.vehicleId, charge.startedAt).length > 0) continue;
      alerts.push({
        ruleCode: "R-07",
        vehicleId: charge.vehicleId,
        period: pointPeriod(charge.startedAt),
        explanation:
          `Ładowanie Tesli ${at(charge.startedAt)}, ${kwh(charge.energyKwh)}` +
          `${charge.costPln !== null ? `, ${pln(charge.costPln)}` : ""}, ładowarka: ${CHARGER[charge.chargerType]} ` +
          `(ładowanie ${charge.id} z Tessie) poza rezerwacją auta z tolerancją ±30 min. Ładowanie na ładowarce firmowej ` +
          "nie tworzy alertu. Możliwe wyjaśnienia: wyjazd bez wpisu w systemie, uzgodnione ładowanie w trasie.",
        evidence: { energy_kwh: charge.energyKwh, cost_pln: charge.costPln, charger_type: charge.chargerType, charge_ids: [charge.id] },
        dedupeKey: `R-07:${charge.id}`,
        people: peopleAround(reservations, charge.vehicleId, charge.startedAt),
      });
    }
    return alerts;
  },
};
