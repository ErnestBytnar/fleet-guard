import { parseOffsetDateTime } from "@/lib/time";

// Parser pliku transakcji paliwowych w formacie z zadania (UTF-8, separator średnik):
//   data_czas;nr_rejestracyjny;karta_ostatnie_4;stacja;litry;kwota_pln;podpis
//   2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell, Kraków;52,00;317,20;Tomasz R.
//
// Zasada importu (CLAUDE.md, D-013): odrzucamy wiersze błędne FORMALNIE (format, brak pola, ujemne litry), nigdy
// podejrzane. 52 l przy baku 50 l, karta innego auta albo transakcja w weekend przechodzą: to sygnały dla reguł.
// Parser nie zna bazy: nieznany numer rejestracyjny i datę z przyszłości odrzuca dopiero funkcja importu w bazie,
// która i tak sprawdza wszystko ponownie (granicą jest Postgres).
//
// Czysta funkcja bez zegara: wynik zależy tylko od tekstu, więc testy są deterministyczne.

export const FUEL_CSV_COLUMNS = [
  "data_czas",
  "nr_rejestracyjny",
  "karta_ostatnie_4",
  "stacja",
  "litry",
  "kwota_pln",
  "podpis",
] as const;

export const MAX_FUEL_CSV_BYTES = 1_000_000;
export const MAX_FUEL_CSV_ROWS = 5_000;
const MAX_TEXT = 120;

export type FuelCsvRow = {
  line: number; // numer linii w pliku (nagłówek = 1)
  occurredAt: string; // chwila w UTC, ISO 8601
  plate: string;
  cardLast4: string;
  station: string;
  liters: string; // kanonicznie z kropką i 2 miejscami („52.00”): bez liczb zmiennoprzecinkowych po drodze
  amountPln: string;
  signature: string | null; // dana z paragonu, nie tożsamość
};

export type FuelCsvLineError = { line: number; message: string };

export type FuelCsvParse =
  | { ok: true; rows: FuelCsvRow[]; errors: FuelCsvLineError[]; dataLines: number }
  | { ok: false; error: string };

// Plik jako bajty → tekst. Tylko poprawny UTF-8 (np. eksport w Windows-1250 zniekształciłby „ó” w nazwie stacji);
// znacznik BOM usuwamy.
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.startsWith("﻿") ? text.slice(1) : text;
  } catch {
    return null;
  }
}

// Jedna linia → pola. Pole może być w cudzysłowie (wtedy może zawierać średnik, a "" oznacza cudzysłów).
// null: niezamknięty cudzysłów albo znaki po cudzysłowie zamykającym.
export function splitCsvLine(line: string, separator = ";"): string[] | null {
  const fields: string[] = [];
  let i = 0;
  for (;;) {
    while (line[i] === " " || line[i] === "\t") i += 1;
    if (line[i] === '"') {
      let value = "";
      i += 1;
      for (;;) {
        if (i >= line.length) return null;
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        value += line[i];
        i += 1;
      }
      while (line[i] === " " || line[i] === "\t") i += 1;
      if (i < line.length && line[i] !== separator) return null;
      fields.push(value);
    } else {
      const end = line.indexOf(separator, i);
      fields.push((end < 0 ? line.slice(i) : line.slice(i, end)).trim());
      if (end < 0) return fields;
      i = end;
    }
    if (i >= line.length) return fields;
    i += 1; // separator
  }
}

// Znaki sterujące (C0, DEL, C1) i niewidoczne znaki formatu (\p{Cf}: zmiana i izolacja kierunku tekstu, znaki
// zerowej szerokości, miękki łącznik) oraz separatory linii i akapitu. Audyt A-03: podrabiają wygląd nazwy stacji
// w UI i w eksporcie (np. „Orlen\u202Eexe.fdp”). Ta sama kontrola w bazie (import_fuel_transactions).
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

// Najwcześniejsza transakcja: początek 2020 roku w Polsce (audyt A-03: data z 1900 roku to błąd pliku, nie sygnał).
export const MIN_FUEL_OCCURRED_AT = new Date("2020-01-01T00:00:00+01:00");
const PLATE = /^[A-Z]{1,3} [A-Z0-9]{3,5}$/;

// Liczba z przecinkiem albo kropką dziesiętną, najwyżej 2 miejsca po przecinku, bez separatorów tysięcy i znaku.
// Zwraca postać kanoniczną „52.00” albo null.
function decimal(raw: string, maxIntDigits: number): string | null {
  const match = new RegExp(`^(\\d{1,${maxIntDigits}})(?:[.,](\\d{1,2}))?$`).exec(raw);
  if (!match) return null;
  const int = match[1]!.replace(/^0+(?=\d)/, "");
  return `${int}.${(match[2] ?? "").padEnd(2, "0")}`;
}

function text(raw: string, field: string, required: boolean, errors: string[]): string | null {
  if (raw === "") {
    if (required) errors.push(`${field}: puste pole.`);
    return null;
  }
  if (CONTROL.test(raw)) {
    errors.push(`${field}: niedozwolone znaki sterujące albo niewidoczne (np. zmiana kierunku tekstu).`);
    return null;
  }
  if (raw.length > MAX_TEXT) {
    errors.push(`${field}: najwyżej ${MAX_TEXT} znaków.`);
    return null;
  }
  return raw;
}

function parseRow(fields: string[], line: number): FuelCsvRow | string {
  const [rawAt, rawPlate, rawCard, rawStation, rawLiters, rawAmount, rawSignature] = fields as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const errors: string[] = [];

  const at = parseOffsetDateTime(rawAt);
  if (!at.ok) {
    errors.push(
      at.reason === "no_offset"
        ? "data_czas: brak strefy czasowej (oczekiwano np. 2026-11-07T10:15:00+01:00)."
        : "data_czas: niepoprawna data (oczekiwano np. 2026-11-07T10:15:00+01:00).",
    );
  }

  if (at.ok && at.instant.getTime() < MIN_FUEL_OCCURRED_AT.getTime()) {
    errors.push("data_czas: data sprzed 2020 roku (sprawdź rok w pliku).");
  }

  const plate = rawPlate.toUpperCase().replace(/\s+/g, " ");
  if (!PLATE.test(plate)) errors.push("nr_rejestracyjny: niepoprawny format (np. RZ 1234A).");

  if (!/^\d{4}$/.test(rawCard)) errors.push("karta_ostatnie_4: oczekiwano 4 cyfr.");

  const station = text(rawStation, "stacja", true, errors);

  const liters = decimal(rawLiters, 4);
  if (liters === null || Number(liters) <= 0) {
    errors.push("litry: liczba większa od zera, najwyżej 2 miejsca po przecinku (np. 52,00).");
  }
  const amount = decimal(rawAmount, 8);
  if (amount === null) errors.push("kwota_pln: liczba nieujemna, najwyżej 2 miejsca po przecinku (np. 317,20).");

  const signature = text(rawSignature, "podpis", false, errors);

  if (errors.length > 0 || !at.ok || station === null || liters === null || amount === null) return errors.join(" ");
  return {
    line,
    occurredAt: at.instant.toISOString(),
    plate,
    cardLast4: rawCard,
    station,
    liters,
    amountPln: amount,
    signature,
  };
}

export function parseFuelCsv(input: string): FuelCsvParse {
  const content = input.startsWith("﻿") ? input.slice(1) : input;
  const lines = content.split(/\r\n|\n|\r/);

  const header = splitCsvLine(lines[0] ?? "");
  const names = header?.map((h) => h.trim().toLowerCase());
  if (!names || names.join(";") !== FUEL_CSV_COLUMNS.join(";")) {
    const hint = (lines[0] ?? "").includes(";") ? "" : " Kolumny oddziela średnik (;).";
    return { ok: false, error: `Pierwszy wiersz musi być nagłówkiem: ${FUEL_CSV_COLUMNS.join(";")}.${hint}` };
  }

  const rows: FuelCsvRow[] = [];
  const errors: FuelCsvLineError[] = [];
  let dataLines = 0;

  for (let index = 1; index < lines.length; index += 1) {
    const raw = lines[index]!;
    if (raw.trim() === "") continue; // pusta linia (np. na końcu pliku) to nie błąd
    const line = index + 1;
    dataLines += 1;
    if (dataLines > MAX_FUEL_CSV_ROWS) {
      return { ok: false, error: `Plik ma ponad ${MAX_FUEL_CSV_ROWS} wierszy z transakcjami; podziel go na mniejsze.` };
    }

    const fields = splitCsvLine(raw);
    if (!fields) {
      errors.push({ line, message: "Niezamknięty cudzysłów albo znaki po cudzysłowie." });
      continue;
    }
    if (fields.length !== FUEL_CSV_COLUMNS.length) {
      errors.push({ line, message: `Oczekiwano ${FUEL_CSV_COLUMNS.length} kolumn oddzielonych średnikiem, jest ${fields.length}.` });
      continue;
    }
    const parsed = parseRow(fields, line);
    if (typeof parsed === "string") errors.push({ line, message: parsed });
    else rows.push(parsed);
  }

  if (dataLines === 0) return { ok: false, error: "Plik nie zawiera wierszy z transakcjami." };
  return { ok: true, rows, errors, dataLines };
}
