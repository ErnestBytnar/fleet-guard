// Wspólne typy reguł wykrywania (D-007): reguła to czysta funkcja „fakty → szkice alertów”, bez bazy i bez zegara.
// Zapis alertów (dedupe_key, osoby powiązane) i uruchamianie reguł dochodzą w F6; tu tylko kontrakt.
// Fakty obejmują to, czego potrzebują zarejestrowane reguły; kolejne reguły dopisują swoje pola.

export type VehicleFacts = { id: string; name: string; plate: string; kind: "ice" | "ev" };

export type ReadingFacts = { id: string; readAt: Date; km: number; voided: boolean };

// Użycie auta (wydanie i zwrot) z odczytami licznika wpisanymi przy nim (wpis ręczny).
export type UsageFacts = {
  id: string;
  reservationId: string;
  vehicleId: string;
  checkedOutAt: Date;
  checkedInAt: Date | null;
  readings: ReadingFacts[];
};

export type RuleInput = {
  vehicles: VehicleFacts[];
  usages: UsageFacts[];
};

// Szkic alertu: dotyczy auta i okresu (analiza §4); osoba jest najwyżej „powiązana” (F6), nigdy „winna”.
export type AlertDraft = {
  ruleCode: string; // R-xx
  vehicleId: string;
  period: { start: Date; end: Date };
  explanation: string; // neutralne, z danymi źródłowymi (ID odczytów, transakcji)
  evidence: Record<string, string | number | null>;
  dedupeKey: string; // stały dla tych samych danych: ponowne uruchomienie nie tworzy duplikatu
};

export type Rule = {
  code: string;
  title: string;
  run(input: RuleInput): AlertDraft[];
};
