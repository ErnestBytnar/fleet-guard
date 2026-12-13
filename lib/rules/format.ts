import { formatDateTime } from "@/lib/time";

// Wspólny zapis liczb i chwil w wyjaśnieniach alertów: polski format, zwykła spacja zamiast twardej (czytelny tekst
// także po skopiowaniu i w eksporcie CSV).

function number(value: number, decimals: number, minDecimals = decimals): string {
  return new Intl.NumberFormat("pl-PL", { minimumFractionDigits: minDecimals, maximumFractionDigits: decimals })
    .format(value)
    .replace(/\s/g, " ");
}

export const km = (value: number) => `${number(value, 1, 0)} km`;
export const liters = (value: number) => `${number(value, 1)} l`;
export const pln = (value: number) => `${number(value, 2)} zł`;
export const plnRounded = (value: number) => `${number(Math.round(value), 0)} zł`;
export const kwh = (value: number) => `${number(value, 1, 0)} kWh`;
export const perHundred = (value: number) => `${number(value, 2, 1)} l/100 km`;
export const at = formatDateTime;

// Zdarzenie w jednej chwili (transakcja, ładowanie) jako okres alertu: zakres [chwila, chwila + 1 min).
export function pointPeriod(instant: Date): { start: Date; end: Date } {
  return { start: instant, end: new Date(instant.getTime() + 60_000) };
}

export function spanPeriod(start: Date, end: Date): { start: Date; end: Date } {
  return end.getTime() > start.getTime() ? { start, end } : pointPeriod(start);
}

// Lista identyfikatorów do treści wyjaśnienia; pełna lista jest w evidence.
export function idList(ids: readonly string[], max = 12): string {
  const shown = ids.slice(0, max).join(", ");
  return ids.length > max ? `${shown} (i ${ids.length - max} więcej)` : shown;
}

export const round = (value: number, decimals = 3) => Math.round(value * 10 ** decimals) / 10 ** decimals;
