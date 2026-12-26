import { addDays, type LocalDate } from "@/lib/time";

// Dni wolne od pracy w Polsce (ustawa o dniach wolnych od pracy) do raportu wykorzystania floty (D-057): stałe
// daty, Wigilia od 2025 r. oraz święta ruchome liczone od Wielkanocy (algorytm Meeusa/Jonesa/Butchera dla
// kalendarza gregoriańskiego). Niedziele (Wielkanoc, Zielone Świątki) i tak nie są dniami roboczymi.

export function easterSunday(year: number): LocalDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function polishHolidays(year: number): Map<LocalDate, string> {
  const easter = easterSunday(year);
  const names: [string, string][] = [
    ["01-01", "Nowy Rok"],
    ["01-06", "Trzech Króli"],
    ["05-01", "Święto Pracy"],
    ["05-03", "Święto Konstytucji 3 Maja"],
    ["08-15", "Wniebowzięcie NMP"],
    ["11-01", "Wszystkich Świętych"],
    ["11-11", "Narodowe Święto Niepodległości"],
    ["12-25", "Boże Narodzenie (pierwszy dzień)"],
    ["12-26", "Boże Narodzenie (drugi dzień)"],
  ];
  const out = new Map<LocalDate, string>(names.map(([md, name]) => [`${year}-${md}`, name]));
  if (year >= 2025) out.set(`${year}-12-24`, "Wigilia Bożego Narodzenia");
  out.set(easter, "Wielkanoc");
  out.set(addDays(easter, 1), "Poniedziałek Wielkanocny");
  out.set(addDays(easter, 49), "Zielone Świątki");
  out.set(addDays(easter, 60), "Boże Ciało");
  return out;
}

// Dzień tygodnia daty lokalnej (0 = niedziela), bez strefy: data kalendarzowa.
function weekday(date: LocalDate): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

// Dni robocze (pon.–pt. bez świąt) w okresie od–do włącznie.
export function workingDays(from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  const holidays = new Map<number, Map<LocalDate, string>>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const year = Number(d.slice(0, 4));
    if (!holidays.has(year)) holidays.set(year, polishHolidays(year));
    const wd = weekday(d);
    if (wd !== 0 && wd !== 6 && !holidays.get(year)!.has(d)) out.push(d);
  }
  return out;
}
