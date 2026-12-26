import { addMonths, isLocalMonth, type LocalMonth } from "@/lib/time";
import type { AlertDraft } from "./types";

// Podgląd „co jeśli” (D-052): ta sama reguła na tych samych faktach z progami aktywnej wersji i z nowymi; różnica po
// dedupe_key (klucz nie zależy od progów, D-051). Czysty moduł: bez bazy i zegara (test jednostkowy).

export const WHAT_IF_MAX_MONTHS = 12;

// Okres w pełnych miesiącach (reguły R-01 i R-03 liczą miesiące kalendarzowe), od 1 do 12, nie później niż bieżący.
export function parseWhatIfPeriod(from: string | undefined, to: string | undefined, current: LocalMonth): { from: LocalMonth; to: LocalMonth } | null {
  const f = from ?? addMonths(current, -2);
  const t = to ?? current;
  if (!isLocalMonth(f) || !isLocalMonth(t) || t < f || t > current) return null;
  return monthsBetween(f, t) <= WHAT_IF_MAX_MONTHS ? { from: f, to: t } : null;
}

export function monthsBetween(from: LocalMonth, to: LocalMonth): number {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm) + 1;
}

export type WhatIfChange = "removed" | "added" | "changed";
export type WhatIfItem = { change: WhatIfChange; key: string; current: AlertDraft | null; proposed: AlertDraft | null };
export type WhatIfDiff = { currentCount: number; proposedCount: number; unchanged: number; items: WhatIfItem[] };

// Pola dowodów, które tylko powtarzają próg (zmieniają się przy każdej zmianie progu): bez nich „zmieniony” znaczy
// inny okres albo inne liczby wyniku.
const PARAM_ECHO = new Set(["threshold_l_100km", "tank_l", "consumption_l_100km"]);

function fingerprint(d: AlertDraft): string {
  const evidence = Object.fromEntries(Object.entries(d.evidence).filter(([k]) => !PARAM_ECHO.has(k)));
  return JSON.stringify([d.vehicleId, d.period.start.getTime(), d.period.end.getTime(), evidence]);
}

export function diffDrafts(current: readonly AlertDraft[], proposed: readonly AlertDraft[]): WhatIfDiff {
  const before = new Map(current.map((d) => [d.dedupeKey, d]));
  const after = new Map(proposed.map((d) => [d.dedupeKey, d]));
  const items: WhatIfItem[] = [];
  let unchanged = 0;
  for (const [key, d] of before) {
    const p = after.get(key);
    if (!p) items.push({ change: "removed", key, current: d, proposed: null });
    else if (fingerprint(d) !== fingerprint(p)) items.push({ change: "changed", key, current: d, proposed: p });
    else unchanged += 1;
  }
  for (const [key, p] of after) if (!before.has(key)) items.push({ change: "added", key, current: null, proposed: p });
  const start = (i: WhatIfItem) => (i.current ?? i.proposed)!.period.start.getTime();
  items.sort((a, b) => start(a) - start(b) || a.key.localeCompare(b.key));
  return { currentCount: current.length, proposedCount: proposed.length, unchanged, items };
}

// Alert w okresie podglądu: okres alertu nachodzi na [from, to).
export const overlaps = (d: AlertDraft, from: Date, to: Date) => d.period.start.getTime() < to.getTime() && d.period.end.getTime() > from.getTime();
