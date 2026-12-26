import type { CoverageReservation } from "./coverage";
import type { ParamSpec, RuleParams } from "./params";

// Wspólne typy reguł wykrywania (D-007): reguła to czysta funkcja „fakty → szkice alertów”, bez bazy i bez zegara.
// Fakty ładuje lib/rules/facts.ts (kluczem secret, bo reguły widzą dane wszystkich), szkice zapisuje
// public.record_alerts() z deduplikacją po dedupe_key. Test golden podaje fakty z treści zadania wprost.

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type VehicleFacts = {
  id: string;
  name: string;
  plate: string;
  kind: "ice" | "ev";
  tankCapacityL: number | null; // spalinowe: pojemność nominalna
  fuelNormL100km: number | null; // spalinowe: norma spalania
};

export type FuelCardFacts = { vehicleId: string; last4: string; active: boolean };

// Rezerwacja (bez celu: reguły go nie potrzebują) z osobą, która ją ma: do listy osób powiązanych.
// createdBy: autor rezerwacji (admin może zarezerwować dla innej osoby); null albo brak = brak autora w danych
// (seed, wpis właściciela bazy). Autor różny od userId jest osobą powiązaną z alertem (D-036).
export type ReservationFacts = CoverageReservation & { userId: string; createdBy?: string | null };

export type ReadingFacts = { id: string; readAt: Date; km: number; voided: boolean };

// Użycie auta (wydanie i zwrot) z odczytami licznika wpisanymi przy nim (wpis ręczny).
export type UsageFacts = {
  id: string;
  reservationId: string;
  vehicleId: string;
  checkedOutAt: Date;
  checkedInAt: Date | null;
  checkedInBy: string | null; // kto wpisał zwrot (inna osoba niż ta z rezerwacji: zwrot przez admina, R-09)
  readings: ReadingFacts[];
};

// Odczyt licznika z API Tesli (bez użycia).
export type ApiReadingFacts = { id: string; vehicleId: string; readAt: Date; km: number };

export type FuelTransactionFacts = {
  id: string;
  vehicleId: string;
  cardLast4: string;
  occurredAt: Date;
  station: string;
  liters: number;
  amountPln: number;
};

export type TeslaDriveFacts = {
  id: string;
  vehicleId: string;
  startedAt: Date;
  endedAt: Date;
  distanceKm: number;
  odometerStartKm: number | null;
  odometerEndKm: number | null;
};

export type TeslaChargeFacts = {
  id: string;
  vehicleId: string;
  startedAt: Date;
  endedAt: Date;
  energyKwh: number;
  costPln: number | null;
  chargerType: "company" | "supercharger" | "other";
};

export type RuleInput = {
  asOf: Date; // chwila stanu faktów: dla auta bez zwrotu (R-09) „do teraz”; reguły nie czytają zegara
  vehicles: VehicleFacts[];
  cards: FuelCardFacts[];
  reservations: ReservationFacts[];
  usages: UsageFacts[];
  apiReadings: ApiReadingFacts[];
  fuelTransactions: FuelTransactionFacts[];
  teslaDrives: TeslaDriveFacts[];
  teslaCharges: TeslaChargeFacts[];
};

// Osoba „powiązana” z alertem: jej rezerwacja albo wpis są w danych źródłowych. Nie oznacza sprawstwa; służy
// m.in. do zakazu zamykania alertu we własnej sprawie (close_alert, Z-07).
export type RelatedPerson = { userId: string; basis: string };

// Szkic alertu: dotyczy auta i okresu (analiza §4). Identyfikatory danych źródłowych w evidence pod stałymi
// kluczami (transaction_ids, reading_ids, usage_ids, reservation_ids, drive_ids, charge_ids): ekran alertu
// pokazuje te wiersze.
export type AlertDraft = {
  ruleCode: string; // R-xx
  vehicleId: string;
  period: { start: Date; end: Date };
  explanation: string; // neutralne, z danymi źródłowymi (ID transakcji, odczytów, przejazdów)
  evidence: Record<string, Json>;
  dedupeKey: string; // stały dla tych samych danych: ponowne uruchomienie nie tworzy duplikatu
  people: RelatedPerson[];
};

// Szkic po ocenie z wersją reguły (D-051): z tą wersją i jej progami alert zapisze record_alerts().
export type VersionedDraft = AlertDraft & { ruleVersion: number };

export type Rule = {
  code: string;
  title: string;
  params: readonly ParamSpec[]; // progi; pusta lista = reguła bez progów
  run(input: RuleInput, params?: RuleParams): AlertDraft[];
};
