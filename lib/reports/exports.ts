import { num, toCsv, type CsvCell } from "@/lib/csv/export";
import type { AlertRow } from "@/lib/alerts/queries";
import type { CostCell, CostView } from "@/lib/reports/costs";
import { ALERT_STATUS_LABELS } from "@/lib/alerts/labels";
import type { ReservationRow, TransactionRow } from "@/lib/fuel/queries";
import { RULE_TITLES } from "@/lib/rules/registry";

// Treść plików CSV z raportów (wymaganie 9). Formatowanie i neutralizację formuł robi lib/csv/export; tu tylko
// kolumny. Teksty z zewnątrz (stacja z pliku operatora, cel rezerwacji, nazwisko z konta Google) idą jako tekst,
// więc są neutralizowane; liczby przez num(), daty jako Date (Europe/Warsaw).

export const EXPORT_KINDS = ["transakcje", "rezerwacje", "alerty"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

const RESERVATION_STATUS: Record<ReservationRow["status"], string> = {
  booked: "zarezerwowana",
  in_use: "w użyciu",
  returned: "zwrócona",
  cancelled: "anulowana",
};

export function transactionsCsv(rows: TransactionRow[]): string {
  return toCsv(
    ["Data i godzina", "Auto", "Nr rejestracyjny", "Karta (ostatnie 4)", "Stacja", "Litry", "Kwota PLN", "Podpis na paragonie", "Rezerwacja", "Osoba z rezerwacji", "ID transakcji"],
    rows.map((t): CsvCell[] => [
      t.occurredAt,
      t.vehicle.name,
      t.vehicle.plate,
      t.cardLast4,
      t.station,
      num(t.liters),
      num(t.amountPln),
      t.signature,
      t.reservationId ? "tak" : "brak",
      t.person,
      t.id,
    ]),
  );
}

export function reservationsCsv(rows: ReservationRow[]): string {
  return toCsv(
    ["Początek", "Koniec", "Auto", "Nr rejestracyjny", "Osoba", "Cel", "Status", "ID rezerwacji"],
    rows.map((r): CsvCell[] => [r.start, r.end, r.vehicle.name, r.vehicle.plate, r.person, r.purpose, RESERVATION_STATUS[r.status], r.id]),
  );
}

export function alertsCsv(rows: AlertRow[]): string {
  return toCsv(
    ["Reguła", "Opis reguły", "Wersja reguły", "Auto", "Nr rejestracyjny", "Okres od", "Okres do", "Stan", "Utworzono", "Zamknięto", "Zamknął(a)", "Komentarz", "Wyjaśnienie", "Osoby powiązane", "ID alertu"],
    rows.map((a): CsvCell[] => [
      a.ruleCode,
      RULE_TITLES[a.ruleCode] ?? "",
      num(a.ruleVersion, 0),
      a.vehicle.name,
      a.vehicle.plate,
      a.start,
      a.end,
      ALERT_STATUS_LABELS[a.status],
      a.createdAt,
      a.closedAt,
      a.closedBy,
      a.closeComment,
      a.explanation,
      a.people.map((p) => p.name ?? "konto usunięte").join(", "),
      a.id,
    ]),
  );
}

// Raporty kosztów (D-044, D-045): kolumny z widoku, na końcu wiersz SUMA. Teksty (nazwisko, auto) neutralizowane,
// liczby przez num() (przecinek dziesiętny), daty jako Date (Europe/Warsaw).
function costCell(cell: CostCell): CsvCell {
  if (cell.kind === "text") return cell.value;
  if (cell.kind === "date") return cell.value;
  return cell.value == null ? null : num(cell.value, cell.decimals);
}

export function costViewCsv(view: CostView): string {
  return toCsv(view.header, [...view.rows.map((row) => row.map(costCell)), view.total.map(costCell)]);
}
