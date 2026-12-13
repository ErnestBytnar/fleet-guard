// Jedyne miejsce, w którym czas lokalny (Europe/Warsaw) zamienia się na chwilę w UTC i z powrotem
// (.claude/rules/app.md, D-031). Baza przechowuje wyłącznie chwile (timestamptz, tstzrange).
//
// Bez biblioteki: Intl.DateTimeFormat z bazą stref ICU (Node i przeglądarki). Biblioteki (Luxon, date-fns-tz)
// po cichu przesuwają godzinę nieistniejącą (02:30 w dniu zmiany na czas letni → 03:30) i wybierają jeden
// z dwóch wariantów godziny powtórzonej. Tu oba przypadki są jawne i aplikacja je odrzuca.

export const TIME_ZONE = "Europe/Warsaw";

export type LocalDate = string; // "YYYY-MM-DD" w Europe/Warsaw
export type LocalTime = string; // "HH:mm" w Europe/Warsaw

export type LocalToInstant =
  | { ok: true; instant: Date }
  // nonexistent: godzina przeskoczona przy zmianie na czas letni; ambiguous: godzina powtórzona przy zmianie
  // na czas zimowy (D-031: odrzucamy, zamiast zgadywać); invalid: zły format albo nieistniejąca data.
  | { ok: false; reason: "nonexistent" | "ambiguous" | "invalid" };

const MINUTE = 60_000;
const DAY = 86_400_000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const partsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

type WallParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function wallParts(instant: Date): WallParts {
  const values: Record<string, number> = {};
  for (const part of partsFormatter.formatToParts(instant)) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return {
    year: values.year ?? NaN,
    month: values.month ?? NaN,
    day: values.day ?? NaN,
    hour: values.hour ?? NaN,
    minute: values.minute ?? NaN,
    second: values.second ?? NaN,
  };
}

// Przesunięcie strefy (minuty na wschód od UTC) w danej chwili.
function offsetMinutes(ms: number): number {
  const floored = Math.floor(ms / 1000) * 1000;
  const p = wallParts(new Date(floored));
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return (wallAsUtc - floored) / MINUTE;
}

const pad = (n: number) => String(n).padStart(2, "0");

function parseDate(date: string): { y: number; m: number; d: number } | null {
  const match = DATE_RE.exec(date);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return { y, m, d };
}

// Czas lokalny → chwila. Kandydaci to przesunięcia strefy z doby przed i po wskazanej godzinie; poprawny jest ten,
// który po zamianie z powrotem daje dokładnie tę samą godzinę lokalną. Zero kandydatów = godzina nie istnieje,
// dwóch = występuje dwa razy.
export function localToInstant(date: LocalDate, time: LocalTime): LocalToInstant {
  const parsedDate = parseDate(date);
  const timeMatch = TIME_RE.exec(time);
  if (!parsedDate || !timeMatch) return { ok: false, reason: "invalid" };
  const { y, m, d } = parsedDate;
  const hh = Number(timeMatch[1]);
  const mm = Number(timeMatch[2]);

  const naive = Date.UTC(y, m - 1, d, hh, mm);
  const offsets = new Set([offsetMinutes(naive - DAY), offsetMinutes(naive), offsetMinutes(naive + DAY)]);
  const matches = new Set<number>();
  for (const offset of offsets) {
    const candidate = naive - offset * MINUTE;
    const p = wallParts(new Date(candidate));
    if (p.year === y && p.month === m && p.day === d && p.hour === hh && p.minute === mm) matches.add(candidate);
  }

  if (matches.size === 0) return { ok: false, reason: "nonexistent" };
  if (matches.size > 1) return { ok: false, reason: "ambiguous" };
  const [instant] = [...matches];
  return { ok: true, instant: new Date(instant as number) };
}

export function warsawWallTime(instant: Date): { date: LocalDate; time: LocalTime } {
  const p = wallParts(instant);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
}

export function warsawDate(instant: Date): LocalDate {
  return warsawWallTime(instant).date;
}

export function formatTime(instant: Date): LocalTime {
  return warsawWallTime(instant).time;
}

// Arytmetyka na datach kalendarzowych (bez godzin, więc bez stref).
export function addDays(date: LocalDate, days: number): LocalDate {
  const parsed = parseDate(date);
  if (!parsed) throw new Error(`Niepoprawna data: ${date}`);
  const shifted = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d + days));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

// Doba lokalna jako [początek, koniec). W Polsce zmiana czasu jest o 02:00/03:00, więc północ zawsze istnieje
// i jest jednoznaczna; doba trwa 23, 24 albo 25 h.
export function dayBounds(date: LocalDate): [Date, Date] {
  const start = localToInstant(date, "00:00");
  const end = localToInstant(addDays(date, 1), "00:00");
  if (!start.ok || !end.ok) throw new Error(`Nie da się wyznaczyć doby: ${date}`);
  return [start.instant, end.instant];
}

// Miesiąc kalendarzowy w Europe/Warsaw: "YYYY-MM".
export type LocalMonth = string;

export function isLocalMonth(text: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text);
}

export function warsawMonth(instant: Date): LocalMonth {
  return warsawDate(instant).slice(0, 7);
}

export function addMonths(month: LocalMonth, months: number): LocalMonth {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const shifted = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}`;
}

// Miesiąc lokalny jako [początek, koniec): północ 1. dnia w Polsce (zawsze istnieje, jak w dayBounds).
export function monthBounds(month: LocalMonth): [Date, Date] {
  if (!isLocalMonth(month)) throw new Error(`Niepoprawny miesiąc: ${month}`);
  const [start] = dayBounds(`${month}-01`);
  const [end] = dayBounds(`${addMonths(month, 1)}-01`);
  return [start, end];
}

// Początek miesiąca przesuniętego o `months` względem miesiąca chwili (0 = bieżący).
export function warsawMonthStart(instant: Date, months = 0): Date {
  return monthBounds(addMonths(warsawMonth(instant), months))[0];
}

const WEEKDAYS = ["niedz.", "pon.", "wt.", "śr.", "czw.", "pt.", "sob."];

export function weekdayShort(date: LocalDate): string {
  const parsed = parseDate(date);
  if (!parsed) throw new Error(`Niepoprawna data: ${date}`);
  return WEEKDAYS[new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d)).getUTCDay()] as string;
}

function shortDate(date: LocalDate): string {
  return `${weekdayShort(date)} ${date.slice(8, 10)}.${date.slice(5, 7)}`;
}

export function formatDayLabel(date: LocalDate, today: LocalDate): string {
  if (date === today) return "Dziś";
  if (date === addDays(today, 1)) return "Jutro";
  if (date === addDays(today, -1)) return "Wczoraj";
  return shortDate(date);
}

function dayWord(date: LocalDate, today: LocalDate): string {
  const label = formatDayLabel(date, today);
  return label === "Dziś" || label === "Jutro" || label === "Wczoraj" ? label.toLowerCase() : label;
}

// Chwila bez odniesienia do „dziś”, z rokiem: do wyjaśnień alertów i eksportu („pt. 06.11.2026 18:00”).
export function formatDateTime(instant: Date): string {
  const { date, time } = warsawWallTime(instant);
  return `${weekdayShort(date)} ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)} ${time}`;
}

// Chwila do wyświetlenia: „dziś 14:00”, „jutro 08:00”, „śr. 16.12 08:00”.
export function formatMoment(instant: Date, now: Date): string {
  const { date, time } = warsawWallTime(instant);
  return `${dayWord(date, warsawDate(now))} ${time}`;
}

// Okres do wyświetlenia: „dziś 14:00–16:30”, „jutro 08:00 – śr. 16.12 16:00”. Koniec dokładnie o północy
// pokazujemy jako 24:00 dnia początku (rezerwacja „do końca dnia”), a nie jako 00:00 następnego.
export function formatRange(start: Date, end: Date, now: Date): string {
  const today = warsawDate(now);
  const s = warsawWallTime(start);
  let e = warsawWallTime(end);
  if (e.time === "00:00" && addDays(s.date, 1) === e.date) e = { date: s.date, time: "24:00" };
  if (s.date === e.date) return `${dayWord(s.date, today)} ${s.time}–${e.time}`;
  return `${dayWord(s.date, today)} ${s.time} – ${dayWord(e.date, today)} ${e.time}`;
}

// Długość okresu „na zegarze ściennym” (Europe/Warsaw): 24.10 18:00 → 25.10 18:00 to 24 h lokalnie, choć mija 25 h.
// Tak liczymy limit „14 dni” (jak trigger reservations_rules w bazie).
export function localDurationMs(start: Date, end: Date): number {
  const wall = (instant: Date) => {
    const p = wallParts(instant);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  };
  return wall(end) - wall(start);
}

// Domyślna godzina „inny termin”: najbliższy pełny kwadrans (w górę) czasu lokalnego. Liczone na chwili,
// więc wynik zawsze istnieje (kwadrans w Polsce nigdy nie wypada w środku przeskoku).
export function nextQuarterHour(now: Date): { date: LocalDate; time: LocalTime } {
  const quarter = 15 * MINUTE;
  return warsawWallTime(new Date(Math.ceil(now.getTime() / quarter) * quarter));
}
