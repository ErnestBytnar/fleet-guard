import { at, km } from "./format";
import { merge, reservationPeople } from "./people";
import { param, type ParamSpec, type RuleParams } from "./params";
import type { AlertDraft, ReadingFacts, RelatedPerson, Rule, RuleInput, UsageFacts } from "./types";

// R-04 (analiza §4): licznik przy wydaniu jest wyższy niż przy poprzednim zwrocie tego samego auta o więcej niż
// 5 km, czyli auto jechało między użyciami bez zapisu. W danych zadania: Octavia 06.11 18:00 → 09.11 08:00, 330 km.
// Tylko auta spalinowe: w Tesli licznik pochodzi z API (D-031), a jazdę bez rezerwacji wykrywają R-05 i R-06.
// Fałszywe alarmy: serwis lub tankowanie przez inną osobę bez rezerwacji, błąd wpisu (unieważnienie przez admina).

export const GAP_TOLERANCE_KM = 5;

export const R04_PARAMS: readonly ParamSpec[] = [
  { key: "gap_tolerance_km", label: "Tolerancja luki licznika", unit: "km", min: 0, max: 500, step: 1, default: GAP_TOLERANCE_KM },
];

function valid(readings: ReadingFacts[]): ReadingFacts[] {
  return readings.filter((r) => !r.voided).sort((a, b) => a.readAt.getTime() - b.readAt.getTime());
}

// Kto oddał auto przed luką i kto je odebrał po niej.
function people(input: RuleInput, prev: UsageFacts, next: UsageFacts): RelatedPerson[] {
  const reservation = (u: UsageFacts) => input.reservations.find((r) => r.id === u.reservationId);
  const before = reservation(prev);
  const after = reservation(next);
  return merge([
    ...(before ? reservationPeople(before, "zwrot auta przed luką licznika") : []),
    ...(after ? reservationPeople(after, "wydanie auta po luce licznika") : []),
  ]);
}

function draft(input: RuleInput, vehicleId: string, prev: UsageFacts, prevEnd: ReadingFacts, next: UsageFacts, nextStart: ReadingFacts): AlertDraft {
  const gap = nextStart.km - prevEnd.km;
  return {
    ruleCode: "R-04",
    vehicleId,
    period: { start: prevEnd.readAt, end: nextStart.readAt },
    explanation:
      `Licznik przy wydaniu ${at(nextStart.readAt)} (${km(nextStart.km)}, odczyt ${nextStart.id}) jest wyższy ` +
      `o ${km(gap)} niż przy poprzednim zwrocie ${at(prevEnd.readAt)} (${km(prevEnd.km)}, odczyt ${prevEnd.id}). ` +
      `W tym czasie nie zapisano użycia auta. Możliwe wyjaśnienia: przejazd bez rezerwacji, serwis, błąd wpisu licznika.`,
    evidence: {
      gap_km: gap,
      previous_usage_id: prev.id,
      previous_reading_id: prevEnd.id,
      previous_km: prevEnd.km,
      next_usage_id: next.id,
      next_reading_id: nextStart.id,
      next_km: nextStart.km,
      usage_ids: [prev.id, next.id],
      reading_ids: [prevEnd.id, nextStart.id],
    },
    dedupeKey: `R-04:${prevEnd.id}:${nextStart.id}`,
    people: people(input, prev, next),
  };
}

export const odometerGap: Rule = {
  code: "R-04",
  title: "Luka licznika między użyciami",
  params: R04_PARAMS,
  run(input, params?: RuleParams) {
    const tolerance = param(R04_PARAMS, params, "gap_tolerance_km");
    const alerts: AlertDraft[] = [];
    for (const vehicle of input.vehicles.filter((v) => v.kind === "ice")) {
      const own = input.usages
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
        if (nextStart.km - prevEnd.km > tolerance) alerts.push(draft(input, vehicle.id, prev, prevEnd, next, nextStart));
      }
    }
    return alerts;
  },
};
