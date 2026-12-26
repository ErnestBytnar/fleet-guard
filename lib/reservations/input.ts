import { z } from "zod";
import { localDurationMs, localToInstant, type LocalToInstant } from "@/lib/time";

// Wejście formularza rezerwacji i zamiana czasu lokalnego na okres [start, koniec) w UTC.
// Te same progi co w bazie (trigger reservations_rules, D-031), żeby komunikat padł przed zapisem; o tym, co
// przejdzie, i tak decyduje baza.

export const DURATIONS = { "1h": 1, "2h": 2, "4h": 4, "8h": 8 } as const;
export type DurationKey = keyof typeof DURATIONS;

const HOUR = 3_600_000;
export const BACKDATE_TOLERANCE_MS = 15 * 60_000;
export const MIN_LENGTH_MS = 15 * 60_000;
export const MAX_LOCAL_LENGTH_MS = 14 * 24 * HOUR;

const optionalText = z.string().trim().max(20).optional().catch(undefined);

// Pola terminu. Cel składamy osobno (composePurpose): lista wielokrotnego wyboru i „Inne”.
export const ReservationInput = z.object({
  vehicleId: z.guid({ error: "Wybierz auto." }),
  start: z.enum(["now", "later"], { error: "Wybierz początek." }),
  startDate: optionalText,
  startTime: optionalText,
  duration: z.enum(["1h", "2h", "4h", "8h", "custom"], { error: "Wybierz czas trwania." }),
  endDate: optionalText,
  endTime: optionalText,
});
export type ReservationInput = z.infer<typeof ReservationInput>;

// Cel rezerwacji (D-042): zaznaczone pozycje listy i opcjonalnie „Inne”. Te same zasady co w bazie
// (reservation_purposes: normalizacja spacji, 3–80 znaków, bez przecinka i znaków sterujących; reservations.purpose
// najwyżej 200 znaków). Wybrane cele łączymy przecinkiem w jednej kolumnie purpose, więc reguły się nie zmieniają.
export const PURPOSE_MIN = 3;
export const PURPOSE_MAX = 80;
const PURPOSE_TOTAL_MAX = 200;

export const PurposeInput = z.object({
  selected: z.array(z.string().max(PURPOSE_TOTAL_MAX)).max(30, { error: "Za dużo celów." }),
  otherOn: z.boolean(),
  other: z.string().max(PURPOSE_TOTAL_MAX, { error: `Inny cel: najwyżej ${PURPOSE_MAX} znaków.` }),
});
export type PurposeInput = z.infer<typeof PurposeInput>;
export type PurposeResult = { ok: true; purpose: string; newPurpose: string | null } | { ok: false; message: string };

export function normalizePurpose(raw: string): string {
  return raw.replace(/[\s\u00a0]+/g, " ").trim();
}

const CONTROL = /[\u0000-\u001f\u007f]/;
// D-047: znaki formatujące (miękki dywiz, zerowa szerokość, zmiana kierunku tekstu, BOM), jak w bazie.
const FORMAT = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

function purposeError(name: string, label: string): string | null {
  if (name.length < PURPOSE_MIN) return `${label}: co najmniej ${PURPOSE_MIN} znaki.`;
  if (name.length > PURPOSE_MAX) return `${label}: najwyżej ${PURPOSE_MAX} znaków.`;
  if (name.includes(",")) return `${label}: bez przecinka (przecinek rozdziela cele).`;
  if (CONTROL.test(name) || FORMAT.test(name)) return `${label}: niedozwolone znaki.`;
  return null;
}

// Nazwa celu na liście (D-047: poprawa nazwy przez admina): te same zasady co „Inne”.
export function validatePurposeName(raw: string): { ok: true; name: string } | { ok: false; message: string } {
  const name = normalizePurpose(raw);
  const error = purposeError(name, "Nazwa celu");
  return error ? { ok: false, message: error } : { ok: true, name };
}

export function composePurpose(input: PurposeInput): PurposeResult {
  const names: string[] = [];
  for (const raw of input.selected) {
    const name = normalizePurpose(raw);
    if (!name) continue;
    const error = purposeError(name, "Cel");
    if (error) return { ok: false, message: error };
    names.push(name);
  }

  let newPurpose: string | null = null;
  if (input.otherOn) {
    const other = normalizePurpose(input.other);
    if (!other) return { ok: false, message: "Wpisz inny cel albo odznacz „Inne”." };
    const error = purposeError(other, "Inny cel");
    if (error) return { ok: false, message: error };
    names.push(other);
    newPurpose = other;
  }

  // Bez powtórzeń bez względu na wielkość liter (np. „Inne” takie samo jak zaznaczona pozycja).
  const seen = new Set<string>();
  const unique = names.filter((name) => {
    const key = name.toLocaleLowerCase("pl");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (unique.length === 0) return { ok: false, message: "Wybierz cel wyjazdu." };

  const purpose = unique.join(", ");
  if (purpose.length > PURPOSE_TOTAL_MAX) {
    return { ok: false, message: `Cele razem: najwyżej ${PURPOSE_TOTAL_MAX} znaków. Wybierz mniej.` };
  }
  return { ok: true, purpose, newPurpose };
}

export type Field = "vehicleId" | "start" | "duration" | "purpose";
export type PeriodResult = { ok: true; start: Date; end: Date } | { ok: false; field: Field; message: string };

function dayMonth(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date.slice(8, 10)}.${date.slice(5, 7)}` : date;
}

// Komunikat dla godziny, której nie da się jednoznacznie zamienić na chwilę (zmiana czasu).
export function localTimeError(result: Extract<LocalToInstant, { ok: false }>, date: string, time: string, what: string): string {
  switch (result.reason) {
    case "nonexistent":
      return `Godzina ${time} nie istnieje ${dayMonth(date)}: tej nocy zegary przesuwa się z 02:00 na 03:00. Wybierz inną godzinę ${what}.`;
    case "ambiguous":
      return `Godzina ${time} występuje ${dayMonth(date)} dwa razy: tej nocy zegary cofa się z 03:00 na 02:00. Wybierz inną godzinę ${what}.`;
    case "invalid":
      return `Podaj datę i godzinę ${what}.`;
  }
}

export function buildPeriod(input: ReservationInput, now: Date): PeriodResult {
  let start: Date;
  if (input.start === "now") {
    start = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  } else {
    const date = input.startDate ?? "";
    const time = input.startTime ?? "";
    const local = localToInstant(date, time);
    if (!local.ok) return { ok: false, field: "start", message: localTimeError(local, date, time, "początku") };
    start = local.instant;
    if (start.getTime() < now.getTime() - BACKDATE_TOLERANCE_MS) {
      return { ok: false, field: "start", message: "Początek jest w przeszłości. Wybierz „Teraz” albo późniejszą godzinę." };
    }
  }

  let end: Date;
  if (input.duration === "custom") {
    const date = input.endDate ?? "";
    const time = input.endTime ?? "";
    const local = localToInstant(date, time);
    if (!local.ok) return { ok: false, field: "duration", message: localTimeError(local, date, time, "końca") };
    end = local.instant;
  } else {
    // Czas trwania to rzeczywiste godziny: 2 h przez zmianę czasu to nadal 2 h jazdy.
    end = new Date(start.getTime() + DURATIONS[input.duration] * HOUR);
  }

  if (end.getTime() <= start.getTime()) return { ok: false, field: "duration", message: "Koniec musi być po początku." };
  if (end.getTime() - start.getTime() < MIN_LENGTH_MS) {
    return { ok: false, field: "duration", message: "Rezerwacja musi trwać co najmniej 15 minut." };
  }
  if (localDurationMs(start, end) > MAX_LOCAL_LENGTH_MS) {
    return { ok: false, field: "duration", message: "Rezerwacja może trwać najwyżej 14 dni." };
  }
  return { ok: true, start, end };
}

// Stan licznika z pola formularza: „45 170”, „45170”, „12 590,5”. Pusty = brak wpisu.
export const OdometerInput = z
  .string()
  .transform((raw) => raw.replace(/[\s\u00a0]/g, "").replace(",", "."))
  // Jeden schemat zamiast unii: zod 4 przy nieudanej unii zwraca ogólne „Invalid input” zamiast tego komunikatu.
  .pipe(
    z
      .string()
      .regex(/^(\d{1,7}(\.\d)?)?$/, { error: "Stan licznika: liczba km (np. 45 170)." })
      .transform((value) => (value === "" ? null : Number(value))),
  );

// „Jak ostatnio” (ulepszenie 5): cele z poprzedniej rezerwacji (połączone przecinkiem), które są dziś na liście.
// Cel ukryty przez admina (D-047) albo spoza listy pomijamy: nie wraca do formularza tylnymi drzwiami.
export function lastPurposes(purpose: string, known: readonly string[]): string[] {
  const byLower = new Map(known.map((k) => [k.toLocaleLowerCase("pl"), k]));
  const out: string[] = [];
  for (const part of purpose.split(",")) {
    const match = byLower.get(part.trim().toLocaleLowerCase("pl"));
    if (match && !out.includes(match)) out.push(match);
  }
  return out;
}
