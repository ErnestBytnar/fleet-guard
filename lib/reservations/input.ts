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

export const ReservationInput = z.object({
  vehicleId: z.guid({ error: "Wybierz auto." }),
  start: z.enum(["now", "later"], { error: "Wybierz początek." }),
  startDate: optionalText,
  startTime: optionalText,
  duration: z.enum(["1h", "2h", "4h", "8h", "custom"], { error: "Wybierz czas trwania." }),
  endDate: optionalText,
  endTime: optionalText,
  purpose: z
    .string({ error: "Podaj cel wyjazdu." })
    .trim()
    .min(1, { error: "Podaj cel wyjazdu." })
    .max(200, { error: "Cel: najwyżej 200 znaków." }),
});
export type ReservationInput = z.infer<typeof ReservationInput>;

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
