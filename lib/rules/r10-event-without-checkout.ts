import { coversEvent, coversInterval } from "./coverage";
import { at, kwh, km, liters, pln, spanPeriod } from "./format";
import { reservationPeople } from "./people";
import type { AlertDraft, ReservationFacts, Rule, RuleInput, TeslaChargeFacts } from "./types";

// R-10 EVENT_IN_RESERVATION_NOT_CHECKED_OUT (D-037; przegląd bezpieczeństwa F8, ustalenie 2): tankowanie, przejazd
// Tesli albo ładowanie poza ładowarką firmową, które pokrywa rezerwacja, ale auta z tej rezerwacji nikt nie wydał.
// Zamyka lukę z A2: admin zakłada rezerwację dla innej osoby i jeździ w jej okresie bez wydania; zdarzenia są wtedy
// „pokryte”, więc R-02, R-06 i R-07 milczą. Reguła uzupełnia je: zdarzenie bez żadnej rezerwacji dalej daje
// R-02/R-06/R-07, nigdy R-10.
// - „Bez wydania” = status booked (statusy ustawiają tylko funkcje bazy; rekord wydania mógłby leżeć przed
//   zakresem faktów) i koniec rezerwacji + 30 min już minął (odbiór jest możliwy do końca rezerwacji, FG012).
// - Pokrycie jak w R-02, R-06, R-07 (coverage.ts): okres ±30 min, period_set_at przed zdarzeniem. Zdarzenie, które
//   pokrywa też rezerwacja z wydaniem (np. styk rezerwacji), należy do wydanego auta: bez alertu.
// - Ładowarka firmowa nie tworzy alertu: nieodebrane auto stoi w firmie.
// - Jeden alert na rezerwację ze wszystkimi zdarzeniami; klucz z ostatnim zdarzeniem (jak R-01): zdarzenie dopisane
//   później (np. kolejna synchronizacja Tessie) tworzy nowy alert z pełną listą.
// W danych zadania każda rezerwacja ma wydanie: brak alertu (golden bez zmian, 10.11 07:50 zostaje bez alertu).
// Fałszywe alarmy: wyjazd bez kliknięcia „Odbierz”, przestawienie auta, przesunięty czas transakcji u operatora.

export const R10_TOLERANCE_MS = 30 * 60_000;
const MAX_LISTED = 12;

const CHARGER: Record<Exclude<TeslaChargeFacts["chargerType"], "company">, string> = {
  supercharger: "Supercharger",
  other: "inna niż firmowa",
};

type Event = { kind: "transaction" | "drive" | "charge"; id: string; start: Date; end: Date; text: string };

function events(input: RuleInput, vehicleId: string): Event[] {
  const list: Event[] = [];
  for (const t of input.fuelTransactions) {
    if (t.vehicleId !== vehicleId) continue;
    list.push({
      kind: "transaction",
      id: t.id,
      start: t.occurredAt,
      end: t.occurredAt,
      text: `tankowanie ${at(t.occurredAt)}, ${liters(t.liters)}, ${pln(t.amountPln)}, ${t.station} (transakcja ${t.id})`,
    });
  }
  for (const d of input.teslaDrives) {
    if (d.vehicleId !== vehicleId) continue;
    list.push({
      kind: "drive",
      id: d.id,
      start: d.startedAt,
      end: d.endedAt,
      text: `przejazd ${at(d.startedAt)} – ${at(d.endedAt)}, ${km(d.distanceKm)} (przejazd ${d.id} z Tessie)`,
    });
  }
  for (const c of input.teslaCharges) {
    if (c.vehicleId !== vehicleId || c.chargerType === "company") continue;
    list.push({
      kind: "charge",
      id: c.id,
      start: c.startedAt,
      end: c.endedAt,
      text: `ładowanie ${at(c.startedAt)}, ${kwh(c.energyKwh)}, ładowarka: ${CHARGER[c.chargerType]} (ładowanie ${c.id} z Tessie)`,
    });
  }
  return list;
}

const covers = (r: ReservationFacts, vehicleId: string, e: Event) =>
  e.kind === "drive" ? coversInterval(r, vehicleId, e.start, e.end) : coversEvent(r, vehicleId, e.start);

function draft(reservation: ReservationFacts, found: Event[]): AlertDraft {
  const sorted = [...found].sort((a, b) => a.start.getTime() - b.start.getTime() || a.id.localeCompare(b.id));
  const last = sorted.at(-1)!;
  const end = new Date(Math.max(...sorted.map((e) => e.end.getTime())));
  const listed = sorted.slice(0, MAX_LISTED).map((e) => e.text).join("; ");
  const more = sorted.length > MAX_LISTED ? ` (i ${sorted.length - MAX_LISTED} więcej)` : "";
  const ids = (kind: Event["kind"]) => sorted.filter((e) => e.kind === kind).map((e) => e.id);
  return {
    ruleCode: "R-10",
    vehicleId: reservation.vehicleId,
    period: spanPeriod(sorted[0]!.start, end),
    explanation:
      `Rezerwacja ${reservation.id} (${at(reservation.start)} – ${at(reservation.end)}) nie ma wydania auta w systemie, ` +
      `a w jej okresie (z tolerancją ±30 min) są zdarzenia z auta: ${listed}${more}. Brak wydania nie mówi, kto używał auta. ` +
      "Możliwe wyjaśnienia: wyjazd bez wpisu odbioru w aplikacji, przestawienie auta, użycie auta przez inną osobę bez rezerwacji.",
    evidence: { reservation_ids: [reservation.id], transaction_ids: ids("transaction"), drive_ids: ids("drive"), charge_ids: ids("charge") },
    dedupeKey: `R-10:${reservation.id}:${last.id}`,
    people: reservationPeople(reservation, "rezerwacja bez wydania auta obejmująca zdarzenia"),
  };
}

export const eventWithoutCheckout: Rule = {
  code: "R-10",
  title: "Zdarzenie w rezerwacji bez wydania auta",
  params: [],
  run(input) {
    const alerts: AlertDraft[] = [];
    const checkedOut = input.reservations.filter((r) => r.status === "in_use" || r.status === "returned");
    for (const reservation of input.reservations) {
      if (reservation.status !== "booked") continue;
      if (reservation.end.getTime() + R10_TOLERANCE_MS > input.asOf.getTime()) continue;
      const found = events(input, reservation.vehicleId).filter(
        (e) => covers(reservation, reservation.vehicleId, e) && !checkedOut.some((r) => covers(r, reservation.vehicleId, e)),
      );
      if (found.length > 0) alerts.push(draft(reservation, found));
    }
    return alerts;
  },
};
