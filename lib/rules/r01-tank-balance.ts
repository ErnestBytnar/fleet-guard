import { at, idList, km, liters, perHundred, pln, plnRounded, round, spanPeriod } from "./format";
import { excessLiters, type Fill, maxAbsorbedLiters, monthlyWindows } from "./fuel";
import { kmRangeAt, manualReadings } from "./odometer";
import { peopleDuring } from "./people";
import { param, type ParamSpec, type RuleParams } from "./params";
import type { AlertDraft, FuelTransactionFacts, Rule, RuleInput, VehicleFacts } from "./types";

// R-01 (analiza §4, D-019): paliwo ponad pojemność baku. Bilans baku jak §1.2, scenariusz A (najkorzystniejszy dla
// kierowców): bak nominalny + 10% (Octavia 55 l), spalanie norma + 1,0 l/100 km (7,5), licznik jako zakres z rejestru.
// Jeden alert na auto i miesiąc z dolną granicą paliwa, które nie mogło trafić do baku, oraz najkrótsze okno
// z nadwyżką (najmniej założeń). W danych zadania: Octavia 03–13.11 ≥ 61,9 l (377 zł), okno 12–13.11 ≥ 19,8 l.
// Fałszywe alarmy: pomylone karty (paliwo w innym aucie), kanister na potrzeby firmy, błąd licznika w rejestrze.

export const TANK_MARGIN = 0.1;
export const CONSUMPTION_MARGIN_L_100KM = 1.0;
export const MIN_EXCESS_L = 5; // [Z] poniżej: zaokrąglenia i pomiar dystrybutora

// Progi jako parametry wersji reguły (D-051); domyślne = stałe wyżej (wersja 1).
export const R01_PARAMS: readonly ParamSpec[] = [
  { key: "tank_margin_pct", label: "Zapas pojemności baku", unit: "%", min: 0, max: 50, step: 1, default: TANK_MARGIN * 100 },
  { key: "consumption_margin_l_100km", label: "Zapas spalania ponad normę", unit: "l/100 km", min: 0, max: 10, step: 0.1, default: CONSUMPTION_MARGIN_L_100KM },
  { key: "min_excess_l", label: "Najmniejsza nadwyżka paliwa", unit: "l", min: 0, max: 100, step: 0.5, default: MIN_EXCESS_L },
];

type R01Thresholds = { tankMarginPct: number; consumptionMargin: number; minExcess: number };

const decimal = (n: number) => n.toLocaleString("pl-PL", { minimumFractionDigits: 1, maximumFractionDigits: 2 });

function shortestWindow(txs: FuelTransactionFacts[], fills: Fill[], capacity: number, perKm: number, minExcess: number) {
  for (let length = 1; length < fills.length; length += 1) {
    let best: { from: number; to: number; excess: number } | undefined;
    for (let from = 0; from + length <= fills.length; from += 1) {
      const excess = excessLiters(fills.slice(from, from + length), capacity, perKm);
      if (excess >= minExcess && (!best || excess > best.excess)) best = { from, to: from + length - 1, excess };
    }
    if (best) return { start: txs[best.from]!.occurredAt, end: txs[best.to]!.occurredAt, excess: best.excess, length };
  }
  return undefined;
}

function evaluateWindow(vehicle: VehicleFacts, month: string, txs: FuelTransactionFacts[], input: RuleInput, t: R01Thresholds): AlertDraft | null {
  const nominal = vehicle.tankCapacityL!;
  const norm = vehicle.fuelNormL100km!;
  const capacity = round(nominal * (1 + t.tankMarginPct / 100), 3);
  const per100 = norm + t.consumptionMargin;
  const perKm = per100 / 100;

  const readings = manualReadings(input.usages, vehicle.id);
  const ranges = txs.map((tx) => kmRangeAt(readings, tx.occurredAt));
  const fills: Fill[] = txs.map((tx, i) => ({ liters: tx.liters, lo: ranges[i]!.lo, hi: ranges[i]!.hi }));
  const excess = excessLiters(fills, capacity, perKm);
  if (excess < t.minExcess) return null;

  const first = txs[0]!;
  const last = txs[txs.length - 1]!;
  const totalLiters = txs.reduce((s, t) => s + t.liters, 0);
  const totalAmount = txs.reduce((s, t) => s + t.amountPln, 0);
  const price = totalAmount / totalLiters;
  const absorbed = maxAbsorbedLiters(fills, capacity, perKm);
  const window = shortestWindow(txs, fills, capacity, perKm, t.minExcess);
  const firstRange = ranges[0]!;
  const lastRange = ranges[ranges.length - 1]!;
  const maxKm = lastRange.hi - firstRange.lo;
  const readingIds = [...new Set(ranges.flatMap((r) => [r.loReadingId, r.hiReadingId]).filter((id): id is string => id !== null))];
  const transactionIds = txs.map((t) => t.id);

  const odometer = Number.isFinite(maxKm)
    ? `Licznik według rejestru użyć: od ${km(firstRange.lo)} do ${km(lastRange.hi)}, czyli najwyżej ${km(maxKm)} między pierwszą a ostatnią transakcją. `
    : "Licznik: brak odczytów po jednej ze stron okresu, przyjęto przebieg najkorzystniejszy dla kierowców. ";
  const assumption = lastRange.noLaterReading
    ? "Po ostatnim odczycie licznika nie ma kolejnego: przyjęto, że auto od niego nie jechało; kolejny odczyt może zmniejszyć wynik. "
    : "";

  return {
    ruleCode: "R-01",
    vehicleId: vehicle.id,
    period: spanPeriod(first.occurredAt, last.occurredAt),
    explanation:
      `W okresie ${at(first.occurredAt)} – ${at(last.occurredAt)} kartą zatankowano ${liters(totalLiters)} w ${txs.length} ` +
      `transakcjach (${pln(totalAmount)}). ${odometer}` +
      `Przy spalaniu do ${perHundred(per100)} (norma ${perHundred(norm)} + ${decimal(t.consumptionMargin)}) i baku do ${liters(capacity)} ` +
      `(${liters(nominal)} + ${t.tankMarginPct.toLocaleString("pl-PL")}%) do baku mogło trafić najwyżej ${liters(absorbed)}. ` +
      `Co najmniej ${liters(excess)} (ok. ${plnRounded(excess * price)}) nie mogło trafić do baku tego auta. ` +
      (window && window.length < txs.length
        ? `Najkrótsze okno z nadwyżką: ${at(window.start)} – ${at(window.end)}, co najmniej ${liters(window.excess)}. `
        : "") +
      assumption +
      "Wynik dotyczy auta i okresu: nie wskazuje transakcji ani osoby. Możliwe wyjaśnienia: tankowanie innego pojazdu " +
      "lub kanistra, błąd rozliczenia, przejazdy bez zapisu licznika, usterka. " +
      `Dane: transakcje ${idList(transactionIds)}; odczyty licznika ${idList(readingIds)}.`,
    evidence: {
      month,
      transactions: txs.length,
      liters_total: round(totalLiters, 2),
      amount_pln: round(totalAmount, 2),
      max_km: Number.isFinite(maxKm) ? maxKm : null,
      tank_l: capacity,
      consumption_l_100km: per100,
      absorbed_max_l: round(absorbed),
      excess_l: round(excess),
      excess_pln: round(excess * price, 2),
      window_start: window ? window.start.toISOString() : null,
      window_end: window ? window.end.toISOString() : null,
      window_excess_l: window ? round(window.excess) : null,
      assumes_no_driving_after_last_reading: lastRange.noLaterReading,
      transaction_ids: transactionIds,
      reading_ids: readingIds,
    },
    // Ostatnia transakcja w kluczu: nowe transakcje w tym samym miesiącu dają nowy alert z pełniejszym bilansem.
    dedupeKey: `R-01:${vehicle.id}:${month}:${last.id}`,
    people: peopleDuring(input.reservations, vehicle.id, first.occurredAt, last.occurredAt),
  };
}

export const tankBalance: Rule = {
  code: "R-01",
  title: "Paliwo ponad pojemność baku (bilans baku)",
  params: R01_PARAMS,
  run(input, params?: RuleParams) {
    const t: R01Thresholds = {
      tankMarginPct: param(R01_PARAMS, params, "tank_margin_pct"),
      consumptionMargin: param(R01_PARAMS, params, "consumption_margin_l_100km"),
      minExcess: param(R01_PARAMS, params, "min_excess_l"),
    };
    const alerts: AlertDraft[] = [];
    for (const vehicle of input.vehicles) {
      if (vehicle.kind !== "ice" || vehicle.tankCapacityL === null || vehicle.fuelNormL100km === null) continue;
      for (const { month, transactions } of monthlyWindows(input.fuelTransactions, vehicle.id)) {
        const alert = evaluateWindow(vehicle, month, transactions, input, t);
        if (alert) alerts.push(alert);
      }
    }
    return alerts;
  },
};
