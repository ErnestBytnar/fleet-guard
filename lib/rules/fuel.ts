import { warsawDate } from "@/lib/time";
import type { FuelTransactionFacts } from "./types";

// Bilans baku (R-01, analiza §1.2, D-019): największa ilość paliwa, która MOGŁA trafić do baku (wariant
// najkorzystniejszy dla kierowców). Reszta zatankowanych litrów to dolna granica paliwa poza autem.
//
// Model: poziom w baku 0…pojemność; między tankowaniami ubywa km × spalanie; licznik przy tankowaniu k leży
// w zakresie [lo_k, hi_k] z rejestru i nie maleje. Zamiast programu liniowego (scripts/analysis/fuel_bounds.py)
// liczymy zachłannie: przed każdym tankowaniem auto przejeżdża tyle, ile pozwala zakres licznika i paliwo w baku,
// a tankowanie wlewa tyle, ile się zmieści. Start z pustym bakiem w najniższym możliwym liczniku. Gdy rejestr
// wymusza więcej km, niż starczyłoby paliwa z kart, przyjmujemy paliwo spoza kart (bak się opróżnia): wynik może
// być tylko łagodniejszy niż w programie liniowym. Zgodność z LP sprawdza scripts/analysis/check_tank_greedy.py
// (5000 losowych przypadków: zachłanny = LP z paliwem spoza kart, nigdy więcej niż LP bez niego).

export type Fill = { liters: number; lo: number; hi: number };

export function maxAbsorbedLiters(fills: readonly Fill[], capacityL: number, litersPerKm: number): number {
  let level = 0;
  let position = fills[0]?.lo ?? 0;
  let absorbed = 0;
  fills.forEach((fill, index) => {
    if (index > 0) {
      let drive = Math.min(litersPerKm * (fill.hi - position), level);
      let next = position + drive / litersPerKm;
      if (next < fill.lo) {
        drive = litersPerKm * (fill.lo - position);
        next = fill.lo;
      }
      level = Math.max(0, level - drive);
      position = next;
    }
    const added = Math.min(fill.liters, capacityL - level);
    level += added;
    absorbed += added;
  });
  return absorbed;
}

export function excessLiters(fills: readonly Fill[], capacityL: number, litersPerKm: number): number {
  const total = fills.reduce((sum, f) => sum + f.liters, 0);
  return Math.max(0, total - maxAbsorbedLiters(fills, capacityL, litersPerKm));
}

// Okno reguł paliwowych: miesiąc kalendarzowy (Europe/Warsaw) transakcji jednego auta. Ten sam zakres co
// rozliczenie księgowości; bak przechodzi przez granicę miesiąca, więc wynik dla miesiąca jest najwyżej łagodniejszy.
export type FuelWindow = { month: string; transactions: FuelTransactionFacts[] };

export function monthlyWindows(transactions: readonly FuelTransactionFacts[], vehicleId: string): FuelWindow[] {
  const byMonth = new Map<string, FuelTransactionFacts[]>();
  for (const tx of transactions) {
    if (tx.vehicleId !== vehicleId) continue;
    const month = warsawDate(tx.occurredAt).slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) ?? []), tx]);
  }
  return [...byMonth]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, txs]) => ({
      month,
      transactions: txs.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id)),
    }));
}
