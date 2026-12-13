import { formatDateTime } from "@/lib/time";
import type { AlertDraft, ReadingFacts, Rule, UsageFacts } from "./types";

// R-04 (analiza §4): licznik przy wydaniu jest wyższy niż przy poprzednim zwrocie tego samego auta o więcej niż
// 5 km, czyli auto jechało między użyciami bez zapisu. W danych zadania: Octavia 06.11 18:00 → 09.11 08:00, 330 km.
// Tylko auta spalinowe: w Tesli licznik pochodzi z API (D-031), a jazdę bez rezerwacji wykrywają R-05 i R-06.
// Fałszywe alarmy: serwis lub tankowanie przez inną osobę bez rezerwacji, błąd wpisu (unieważnienie przez admina).

export const GAP_TOLERANCE_KM = 5;

const km = (value: number) => `${new Intl.NumberFormat("pl-PL").format(value).replace(/ /g, " ")} km`;

function valid(readings: ReadingFacts[]): ReadingFacts[] {
  return readings.filter((r) => !r.voided).sort((a, b) => a.readAt.getTime() - b.readAt.getTime());
}

function draft(vehicleId: string, prev: UsageFacts, prevEnd: ReadingFacts, next: UsageFacts, nextStart: ReadingFacts): AlertDraft {
  const gap = nextStart.km - prevEnd.km;
  return {
    ruleCode: "R-04",
    vehicleId,
    period: { start: prevEnd.readAt, end: nextStart.readAt },
    explanation:
      `Licznik przy wydaniu ${formatDateTime(nextStart.readAt)} (${km(nextStart.km)}, odczyt ${nextStart.id}) jest wyższy ` +
      `o ${km(gap)} niż przy poprzednim zwrocie ${formatDateTime(prevEnd.readAt)} (${km(prevEnd.km)}, odczyt ${prevEnd.id}). ` +
      `W tym czasie nie zapisano użycia auta. Możliwe wyjaśnienia: przejazd bez rezerwacji, serwis, błąd wpisu licznika.`,
    evidence: {
      gap_km: gap,
      previous_usage_id: prev.id,
      previous_reading_id: prevEnd.id,
      previous_km: prevEnd.km,
      next_usage_id: next.id,
      next_reading_id: nextStart.id,
      next_km: nextStart.km,
    },
    dedupeKey: `R-04:${prevEnd.id}:${nextStart.id}`,
  };
}

export const odometerGap: Rule = {
  code: "R-04",
  title: "Luka licznika między użyciami",
  run({ vehicles, usages }) {
    const alerts: AlertDraft[] = [];
    for (const vehicle of vehicles.filter((v) => v.kind === "ice")) {
      const own = usages
        .filter((u) => u.vehicleId === vehicle.id)
        .sort((a, b) => a.checkedOutAt.getTime() - b.checkedOutAt.getTime());
      for (let i = 1; i < own.length; i += 1) {
        const prev = own[i - 1]!;
        const next = own[i]!;
        const prevReadings = valid(prev.readings);
        const nextReadings = valid(next.readings);
        // Koniec poprzedniego = odczyt przy zwrocie; brak zwrotu albo odczytu to brak danych, a nie luka.
        const prevEnd = prev.checkedInAt ? prevReadings.findLast((r) => r.readAt.getTime() >= prev.checkedInAt!.getTime()) : undefined;
        const nextStart = nextReadings.find((r) => r.readAt.getTime() <= next.checkedOutAt.getTime());
        if (!prevEnd || !nextStart) continue;
        if (nextStart.km - prevEnd.km > GAP_TOLERANCE_KM) alerts.push(draft(vehicle.id, prev, prevEnd, next, nextStart));
      }
    }
    return alerts;
  },
};
