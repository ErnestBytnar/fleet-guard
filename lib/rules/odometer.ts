import type { ReadingFacts, UsageFacts } from "./types";

// Licznik auta spalinowego w chwili zdarzenia (tankowania) jako ZAKRES z rejestru użyć (analiza §1.2, D-019):
// od ostatniego odczytu przed zdarzeniem do pierwszego po nim. W trakcie użycia to licznik przy wydaniu i zwrocie,
// poza nim: ostatni zwrot i następne wydanie. Brak odczytu przed: dowolnie mało (−∞); brak odczytu po: auto nie
// jechało od ostatniego odczytu (ZAŁ-4), co zaznaczamy w wyjaśnieniu; brak obu: dowolnie dużo (+∞).

export type KmRange = {
  lo: number;
  hi: number;
  loReadingId: string | null;
  hiReadingId: string | null;
  noLaterReading: boolean;
};

export function manualReadings(usages: UsageFacts[], vehicleId: string): ReadingFacts[] {
  return usages
    .filter((u) => u.vehicleId === vehicleId)
    .flatMap((u) => u.readings)
    .filter((r) => !r.voided)
    .sort((a, b) => a.readAt.getTime() - b.readAt.getTime() || a.km - b.km);
}

export function kmRangeAt(readings: ReadingFacts[], instant: Date): KmRange {
  const t = instant.getTime();
  const before = readings.findLast((r) => r.readAt.getTime() <= t);
  const after = readings.find((r) => r.readAt.getTime() >= t);
  return {
    lo: before?.km ?? Number.NEGATIVE_INFINITY,
    hi: after?.km ?? before?.km ?? Number.POSITIVE_INFINITY,
    loReadingId: before?.id ?? null,
    hiReadingId: after?.id ?? before?.id ?? null,
    noLaterReading: !after && Boolean(before),
  };
}
