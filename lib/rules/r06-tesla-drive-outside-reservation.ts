import { coversInterval } from "./coverage";
import { at, km, spanPeriod } from "./format";
import { peopleAround } from "./people";
import type { AlertDraft, Rule } from "./types";

// R-06 (analiza §4, wymaganie Tessie): przejazd Tesli, którego nie pokrywa od początku do końca żadna rezerwacja
// (±30 min; rezerwacja ustawiona po starcie przejazdu się nie liczy, D-032). Alert na każdy przejazd.
// W danych zadania: 17.11 20:30 (162 km) i 18.11 07:20 (165 km). Bez alertu: 16.11, 17.11 w dzień, 19.11.
// Dane z Tessie nie mówią, kto prowadził. Fałszywe alarmy: przestawienie auta na parkingu, wyjazd bez wpisu.

export const teslaDriveOutsideReservation: Rule = {
  code: "R-06",
  title: "Przejazd Tesli bez rezerwacji",
  params: [],
  run({ reservations, teslaDrives }) {
    const alerts: AlertDraft[] = [];
    for (const drive of teslaDrives) {
      if (reservations.some((r) => coversInterval(r, drive.vehicleId, drive.startedAt, drive.endedAt))) continue;
      alerts.push({
        ruleCode: "R-06",
        vehicleId: drive.vehicleId,
        period: spanPeriod(drive.startedAt, drive.endedAt),
        explanation:
          `Przejazd Tesli ${at(drive.startedAt)} – ${at(drive.endedAt)}, ${km(drive.distanceKm)} (przejazd ${drive.id} z Tessie) ` +
          "nie mieści się w żadnej rezerwacji auta z tolerancją ±30 min. Dane z Tessie nie mówią, kto prowadził. " +
          "Możliwe wyjaśnienia: wyjazd bez wpisu w systemie, przestawienie auta, klucz w telefonie albo karta-klucz u innej osoby.",
        evidence: { distance_km: drive.distanceKm, drive_ids: [drive.id] },
        dedupeKey: `R-06:${drive.id}`,
        people: peopleAround(reservations, drive.vehicleId, drive.startedAt),
      });
    }
    return alerts;
  },
};
