import { at, idList, km, liters, perHundred, round, spanPeriod } from "./format";
import { monthlyWindows } from "./fuel";
import { kmRangeAt, manualReadings } from "./odometer";
import { peopleDuring } from "./people";
import { param, type ParamSpec, type RuleParams } from "./params";
import type { AlertDraft, Rule } from "./types";

// R-03 (analiza §4, sygnał o niskiej wadze): średnie spalanie w miesiącu ponad 1,5 × normę przy co najmniej
// 3 transakcjach i 500 km. Paliwo: litry z transakcji po pierwszej (pierwsza napełnia bak przed okresem); km:
// NAJWIĘCEJ według rejestru (ostatni możliwy licznik przy ostatniej transakcji − pierwszy możliwy przy pierwszej),
// więc spalanie jest najniższe możliwe. W danych zadania: Octavia 176 l / 1295 km = 13,6 l/100 km (próg 9,75).
// Fałszywe alarmy: zima, krótkie trasy, przyczepa; liczba zakłada podobny poziom paliwa przy pierwszej i ostatniej
// transakcji.

export const MIN_TRANSACTIONS = 3;
export const MIN_KM = 500;
export const NORM_FACTOR = 1.5;

export const R03_PARAMS: readonly ParamSpec[] = [
  { key: "min_transactions", label: "Najmniej transakcji w miesiącu", unit: "", min: 2, max: 50, step: 1, integer: true, default: MIN_TRANSACTIONS },
  { key: "min_km", label: "Najmniejszy przebieg", unit: "km", min: 0, max: 20000, step: 50, default: MIN_KM },
  { key: "norm_factor", label: "Próg spalania (wielokrotność normy)", unit: "×", min: 1, max: 5, step: 0.05, default: NORM_FACTOR },
];

export const periodConsumption: Rule = {
  code: "R-03",
  title: "Spalanie okresowe ponad normę (słaby sygnał)",
  params: R03_PARAMS,
  run(input, params?: RuleParams) {
    const minTransactions = param(R03_PARAMS, params, "min_transactions");
    const minKm = param(R03_PARAMS, params, "min_km");
    const normFactor = param(R03_PARAMS, params, "norm_factor");
    const alerts: AlertDraft[] = [];
    for (const vehicle of input.vehicles) {
      if (vehicle.kind !== "ice" || vehicle.fuelNormL100km === null) continue;
      const readings = manualReadings(input.usages, vehicle.id);
      for (const { month, transactions: txs } of monthlyWindows(input.fuelTransactions, vehicle.id)) {
        if (txs.length < minTransactions) continue;
        const first = txs[0]!;
        const last = txs[txs.length - 1]!;
        const from = kmRangeAt(readings, first.occurredAt);
        const to = kmRangeAt(readings, last.occurredAt);
        const maxKm = to.hi - from.lo;
        if (!Number.isFinite(maxKm) || maxKm < minKm) continue;
        const fuel = txs.slice(1).reduce((s, t) => s + t.liters, 0);
        const rate = (fuel / maxKm) * 100;
        const threshold = vehicle.fuelNormL100km * normFactor;
        if (rate <= threshold) continue;

        const readingIds = [from.loReadingId, to.hiReadingId].filter((id): id is string => id !== null);
        const transactionIds = txs.map((t) => t.id);
        alerts.push({
          ruleCode: "R-03",
          vehicleId: vehicle.id,
          period: spanPeriod(first.occurredAt, last.occurredAt),
          explanation:
            `W okresie ${at(first.occurredAt)} – ${at(last.occurredAt)}: ${txs.length} transakcji. Po pierwszej zatankowano ` +
            `${liters(fuel)}, a licznik według rejestru wzrósł najwyżej o ${km(maxKm)} (od ${km(from.lo)} do ${km(to.hi)}). ` +
            `Średnie spalanie wynosi co najmniej ${perHundred(round(rate, 1))}, próg to ${normFactor.toLocaleString("pl-PL")} × norma = ${perHundred(threshold)}. ` +
            "Sygnał o niskiej wadze: zima, krótkie trasy lub przyczepa podnoszą spalanie, a wynik zakłada podobny poziom " +
            "paliwa przy pierwszej i ostatniej transakcji. Nie wskazuje transakcji ani osoby. " +
            `Dane: transakcje ${idList(transactionIds)}; odczyty licznika ${idList(readingIds)}.`,
          evidence: {
            month,
            transactions: txs.length,
            liters_after_first: round(fuel, 2),
            max_km: maxKm,
            consumption_l_100km: round(rate, 2),
            threshold_l_100km: round(threshold, 2),
            transaction_ids: transactionIds,
            reading_ids: readingIds,
          },
          dedupeKey: `R-03:${vehicle.id}:${month}:${last.id}`,
          people: peopleDuring(input.reservations, vehicle.id, first.occurredAt, last.occurredAt),
        });
      }
    }
    return alerts;
  },
};
