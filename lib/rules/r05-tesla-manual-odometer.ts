import { at, km, spanPeriod } from "./format";
import { reservationPeople } from "./people";
import { param, type ParamSpec, type RuleParams } from "./params";
import type { AlertDraft, RelatedPerson, Rule, RuleInput, UsageFacts } from "./types";

// R-05 (analiza §4, wymaganie Tessie): licznik wpisany ręcznie przy wydaniu albo zwrocie Tesli różni się od
// licznika z auta (Tessie) o więcej niż 2 km. Licznik z auta w chwili wpisu: koniec ostatniego przejazdu (albo
// odczyt z API) przed wpisem i początek pierwszego po nim; auto zaparkowane między przejazdami ma ten sam licznik.
// Jeden alert na użycie. W danych zadania: 19.11 wpis 12 760 przy liczniku auta 13 088 (i zwrot 12 790 przy 13 118).
// Bez alertu: 17.11 zwrot 12 760 przy 12 761 (1 km, zaokrąglenie), 16.11 (zgodne). Fałszywe alarmy: inna jednostka
// licznika z API (mile, do potwierdzenia w F7), pomyłka przy przepisywaniu.

export const MANUAL_TOLERANCE_KM = 2;

export const R05_PARAMS: readonly ParamSpec[] = [
  { key: "tolerance_km", label: "Tolerancja wpisu ręcznego", unit: "km", min: 0, max: 100, step: 1, default: MANUAL_TOLERANCE_KM },
];

type ApiPoint = { at: number; km: number; driveId: string | null; readingId: string | null };

function apiPoints(input: RuleInput, vehicleId: string): ApiPoint[] {
  const points: ApiPoint[] = [];
  for (const d of input.teslaDrives) {
    if (d.vehicleId !== vehicleId) continue;
    if (d.odometerStartKm !== null) points.push({ at: d.startedAt.getTime(), km: d.odometerStartKm, driveId: d.id, readingId: null });
    if (d.odometerEndKm !== null) points.push({ at: d.endedAt.getTime(), km: d.odometerEndKm, driveId: d.id, readingId: null });
  }
  for (const r of input.apiReadings) {
    if (r.vehicleId === vehicleId) points.push({ at: r.readAt.getTime(), km: r.km, driveId: null, readingId: r.id });
  }
  return points.sort((a, b) => a.at - b.at || a.km - b.km);
}

function apiKmAt(points: ApiPoint[], t: number) {
  const before = points.findLast((p) => p.at <= t);
  const after = points.find((p) => p.at >= t);
  if (!before && !after) return null;
  const a = before?.km ?? after!.km;
  const b = after?.km ?? before!.km;
  return { lo: Math.min(a, b), hi: Math.max(a, b), sources: [before, after].filter((p): p is ApiPoint => Boolean(p)) };
}

function owner(input: RuleInput, usage: UsageFacts): RelatedPerson[] {
  const reservation = input.reservations.find((r) => r.id === usage.reservationId);
  return reservation ? reservationPeople(reservation, "wpis licznika przy rezerwacji") : [];
}

export const teslaManualOdometer: Rule = {
  code: "R-05",
  title: "Licznik wpisany ręcznie różny od licznika Tesli",
  params: R05_PARAMS,
  run(input, params?: RuleParams) {
    const tolerance = param(R05_PARAMS, params, "tolerance_km");
    const alerts: AlertDraft[] = [];
    for (const vehicle of input.vehicles.filter((v) => v.kind === "ev")) {
      const points = apiPoints(input, vehicle.id);
      if (points.length === 0) continue;
      for (const usage of input.usages.filter((u) => u.vehicleId === vehicle.id)) {
        const mismatches = usage.readings
          .filter((r) => !r.voided)
          .sort((a, b) => a.readAt.getTime() - b.readAt.getTime())
          .flatMap((reading) => {
            const api = apiKmAt(points, reading.readAt.getTime());
            if (!api) return [];
            const diff = reading.km < api.lo ? api.lo - reading.km : reading.km > api.hi ? reading.km - api.hi : 0;
            return diff > tolerance ? [{ reading, api, diff }] : [];
          });
        if (mismatches.length === 0) continue;

        const label = (t: Date) =>
          t.getTime() === usage.checkedOutAt.getTime() ? "przy wydaniu" : t.getTime() === usage.checkedInAt?.getTime() ? "przy zwrocie" : "wpisany";
        const lines = mismatches.map(({ reading, api, diff }) => {
          const apiText = api.lo === api.hi ? km(api.lo) : `${km(api.lo)}–${km(api.hi)}`;
          const source = api.sources.map((p) => (p.driveId ? `przejazd ${p.driveId}` : `odczyt ${p.readingId}`));
          return (
            `Licznik ${label(reading.readAt)} ${at(reading.readAt)}: ${km(reading.km)} (odczyt ${reading.id}), ` +
            `licznik z auta: ${apiText} (${[...new Set(source)].join(", ")}), różnica ${km(diff)}.`
          );
        });
        const first = mismatches[0]!.reading;
        const last = mismatches[mismatches.length - 1]!.reading;
        alerts.push({
          ruleCode: "R-05",
          vehicleId: vehicle.id,
          period: spanPeriod(first.readAt, last.readAt),
          explanation:
            `${lines.join(" ")} Tolerancja to ${km(tolerance)}. Licznik Tesli pochodzi z auta (Tessie), wpis ręczny ` +
            "służy tylko do porównania. Możliwe wyjaśnienia: przepisanie stanu z poprzedniego wpisu zamiast z auta, " +
            "pomyłka przy wpisie, inna jednostka licznika.",
          evidence: {
            usage_ids: [usage.id],
            reservation_ids: [usage.reservationId],
            reading_ids: mismatches.map((m) => m.reading.id),
            drive_ids: [...new Set(mismatches.flatMap((m) => m.api.sources.map((p) => p.driveId)).filter((id): id is string => id !== null))],
            readings: mismatches.map(({ reading, api, diff }) => ({
              reading_id: reading.id,
              manual_km: reading.km,
              api_km_min: api.lo,
              api_km_max: api.hi,
              diff_km: diff,
            })),
          },
          dedupeKey: `R-05:${usage.id}`,
          people: owner(input, usage),
        });
      }
    }
    return alerts;
  },
};
