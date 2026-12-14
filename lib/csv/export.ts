import { warsawWallTime } from "@/lib/time";

// Eksport CSV dla polskiego Excela (wymaganie 9, Z-13). Jedyna droga eksportu w aplikacji (.claude/rules/app.md).
// - BOM UTF-8 (Excel inaczej czyta plik jako Windows-1250), separator średnik (przecinek jest separatorem
//   dziesiętnym), końce linii CRLF.
// - Każda komórka TEKSTOWA zaczynająca się od = + - @, tabulatora, CR albo LF (także po spacjach i w wersji
//   pełnej szerokości ＝ ＋ － ＠) dostaje na początku apostrof: Excel pokaże ją jako tekst i nie wykona formuły
//   (OWASP „CSV Injection”). Dotyczy też nagłówków i tekstów z bazy (nazwa stacji z pliku operatora, cel
//   rezerwacji, imię z konta Google, wyjaśnienie alertu).
// - Liczby i daty formatujemy sami (num(), Date), więc nie przechodzą przez neutralizację: liczba ujemna zostaje
//   liczbą („-12,50”), a nie tekstem z apostrofem.

export type CsvNumber = { kind: "number"; value: number; decimals: number };
export type CsvCell = string | CsvNumber | Date | null | undefined;

export const num = (value: number, decimals = 2): CsvNumber => ({ kind: "number", value, decimals });

const SEPARATOR = ";";
const EOL = "\r\n";
const BOM = "﻿";

const FORMULA_START = /^[\s\u00a0]*[=+\-@＝＋－＠]|^[\t\r\n]/;

export function neutralize(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function quote(text: string): string {
  return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function formatNumber({ value, decimals }: CsvNumber): string {
  if (!Number.isFinite(value)) return "";
  return value.toFixed(decimals).replace(".", ",");
}

// Data i godzina w Europe/Warsaw: „2026-11-07 10:15” (Excel rozpoznaje ją jako datę).
function formatDate(instant: Date): string {
  const { date, time } = warsawWallTime(instant);
  return `${date} ${time}`;
}

export function formatCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) return formatDate(cell);
  if (typeof cell === "string") return quote(neutralize(cell));
  return formatNumber(cell);
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(formatCell).join(SEPARATOR));
  return BOM + lines.join(EOL) + EOL;
}

// Odpowiedź HTTP z plikiem. Nazwa pliku tylko z bezpiecznych znaków (nagłówek Content-Disposition).
export function csvResponse(fileName: string, body: string): Response {
  const safe = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safe}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
