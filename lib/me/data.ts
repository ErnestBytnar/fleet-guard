import { num, toCsv, type CsvCell } from "@/lib/csv/export";
import { zipStore, type ZipEntry } from "@/lib/csv/zip";

// „Moje dane” (D-056): wynik public.export_my_data() (jsonb) jako jeden plik JSON albo ZIP z plikami CSV (przez
// lib/csv/export: neutralizacja formuł, BOM, średnik). Kolumny jawne, więc plik ma stały układ.

type Kind = "text" | "date" | "number" | "integer" | "bool";
type Column = { key: string; label: string; kind?: Kind };
type Section = { key: string; file: string; title: string; columns: Column[] };

const date = (key: string, label: string): Column => ({ key, label, kind: "date" });

export const MY_DATA_SECTIONS: Section[] = [
  {
    key: "reservations",
    file: "rezerwacje.csv",
    title: "Rezerwacje",
    columns: [
      { key: "id", label: "ID" },
      { key: "vehicle", label: "Auto" },
      date("start", "Początek"),
      date("end", "Koniec"),
      { key: "purpose", label: "Cel" },
      { key: "status", label: "Stan" },
      date("created_at", "Utworzona"),
      { key: "created_by", label: "Utworzył(a)" },
      date("released_at", "Zwolniona"),
      { key: "correction_reason", label: "Powód zmiany" },
      date("corrected_at", "Zmieniona"),
      { key: "corrected_by", label: "Zmienił(a)" },
    ],
  },
  {
    key: "usages",
    file: "wydania.csv",
    title: "Wydania i zwroty",
    columns: [
      { key: "id", label: "ID" },
      { key: "reservation_id", label: "ID rezerwacji" },
      date("checked_out_at", "Wydanie"),
      { key: "checked_out_by", label: "Wydanie wpisał(a)" },
      date("checked_in_at", "Zwrot"),
      { key: "checked_in_by", label: "Zwrot wpisał(a)" },
      { key: "admin_check_in_reason", label: "Powód zwrotu przez administratora" },
    ],
  },
  {
    key: "odometer_readings",
    file: "odczyty.csv",
    title: "Odczyty licznika",
    columns: [
      { key: "id", label: "ID" },
      { key: "vehicle", label: "Auto" },
      { key: "usage_id", label: "ID wydania" },
      date("read_at", "Czas odczytu"),
      { key: "km", label: "Licznik km", kind: "number" },
      { key: "source", label: "Źródło" },
      { key: "recorded_by", label: "Wpisał(a)" },
      date("voided_at", "Unieważniony"),
      { key: "voided_reason", label: "Powód unieważnienia" },
      { key: "voided_by", label: "Unieważnił(a)" },
    ],
  },
  {
    key: "fuel_transactions",
    file: "transakcje.csv",
    title: "Transakcje kartą",
    columns: [
      { key: "id", label: "ID" },
      { key: "reservation_id", label: "ID rezerwacji" },
      { key: "vehicle", label: "Auto" },
      date("occurred_at", "Czas"),
      { key: "station", label: "Stacja" },
      { key: "liters", label: "Litry", kind: "number" },
      { key: "amount_pln", label: "Kwota zł", kind: "number" },
      { key: "card_last4", label: "Karta (4 ostatnie cyfry)" },
    ],
  },
  {
    key: "tesla_drives",
    file: "przejazdy-tesla.csv",
    title: "Przejazdy Tesli",
    columns: [
      { key: "id", label: "ID" },
      { key: "reservation_id", label: "ID rezerwacji" },
      date("started_at", "Początek"),
      date("ended_at", "Koniec"),
      { key: "distance_km", label: "Dystans km", kind: "number" },
      { key: "odometer_start_km", label: "Licznik na początku", kind: "number" },
      { key: "odometer_end_km", label: "Licznik na końcu", kind: "number" },
    ],
  },
  {
    key: "tesla_charges",
    file: "ladowania-tesla.csv",
    title: "Ładowania Tesli",
    columns: [
      { key: "id", label: "ID" },
      { key: "reservation_id", label: "ID rezerwacji" },
      date("started_at", "Początek"),
      date("ended_at", "Koniec"),
      { key: "energy_kwh", label: "Energia kWh", kind: "number" },
      { key: "cost_pln", label: "Koszt zł", kind: "number" },
      { key: "charger_type", label: "Ładowarka" },
    ],
  },
  {
    key: "purposes_added",
    file: "cele.csv",
    title: "Dodane cele rezerwacji",
    columns: [{ key: "name", label: "Cel" }, date("created_at", "Dodany"), { key: "hidden", label: "Ukryty", kind: "bool" }],
  },
  {
    key: "alerts",
    file: "alerty.csv",
    title: "Alerty, w których jestem osobą powiązaną",
    columns: [
      { key: "id", label: "ID" },
      { key: "rule_code", label: "Reguła" },
      { key: "vehicle", label: "Auto" },
      date("start", "Początek okresu"),
      date("end", "Koniec okresu"),
      { key: "status", label: "Stan" },
      date("created_at", "Utworzony"),
      { key: "basis", label: "Podstawa powiązania" },
    ],
  },
  {
    key: "alert_explanations",
    file: "wyjasnienia.csv",
    title: "Moje wyjaśnienia",
    columns: [
      { key: "alert_id", label: "ID alertu" },
      { key: "body", label: "Treść" },
      date("created_at", "Dodane"),
      date("updated_at", "Zmienione"),
      { key: "seen", label: "Przeczytane przez administratora", kind: "bool" },
    ],
  },
  {
    key: "data_exports",
    file: "eksporty.csv",
    title: "Moje eksporty danych",
    columns: [{ key: "format", label: "Format" }, date("created_at", "Czas")],
  },
];

export type MyData = Record<string, unknown>;

function cell(value: unknown, kind: Kind = "text"): CsvCell {
  if (value === null || value === undefined) return null;
  if (kind === "date") return typeof value === "string" ? new Date(value) : null;
  if (kind === "number") return typeof value === "number" ? num(value, Number.isInteger(value) ? 0 : 2) : typeof value === "string" ? num(Number(value), 2) : null;
  if (kind === "bool") return value === true ? "tak" : "nie";
  return String(value);
}

const rows = (data: MyData, key: string): Record<string, unknown>[] => (Array.isArray(data[key]) ? (data[key] as Record<string, unknown>[]) : []);

export function myDataCsvFiles(data: MyData): ZipEntry[] {
  const profile = (data.profile ?? {}) as Record<string, unknown>;
  const files: ZipEntry[] = [
    {
      name: "profil.csv",
      content: toCsv(
        ["ID", "E-mail", "Nazwa", "Aktywne", "Konto od", "Rola", "Rola od", "Wygenerowano"],
        [[cell(profile.id), cell(profile.email), cell(profile.display_name), cell(profile.is_active, "bool"), cell(profile.created_at, "date"), cell(data.role), cell(data.role_granted_at, "date"), cell(data.generated_at, "date")]],
      ),
    },
  ];
  for (const s of MY_DATA_SECTIONS) {
    files.push({ name: s.file, content: toCsv(s.columns.map((c) => c.label), rows(data, s.key).map((r) => s.columns.map((c) => cell(r[c.key], c.kind)))) });
  }
  return files;
}

export function myDataZip(data: MyData, at: Date): Uint8Array<ArrayBuffer> {
  return zipStore(myDataCsvFiles(data), at);
}

export function myDataJson(data: MyData): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}
