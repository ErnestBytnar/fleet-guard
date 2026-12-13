// Zajętość aut jako czyste funkcje (bez bazy): stan auta „teraz”, kolizje i bloki na osi doby.
// Wejście to wyłącznie auto i okres z vehicle_availability() (bez osób).

export type Busy = { vehicleId: string; start: Date; end: Date };

export type VehicleNow =
  | { kind: "free" } // wolne w całym oknie zapytania
  | { kind: "free_until"; until: Date } // wolne teraz, następna rezerwacja od `until`
  | { kind: "busy_until"; until: Date }; // zajęte teraz do `until` (z rezerwacjami jedna po drugiej)

export function vehicleNow(busy: Busy[], vehicleId: string, now: Date): VehicleNow {
  const own = busy.filter((b) => b.vehicleId === vehicleId).sort((a, b) => a.start.getTime() - b.start.getTime());
  const current = own.find((b) => b.start <= now && now < b.end);
  if (current) {
    // Rezerwacje stykające się końcem z początkiem tworzą jeden ciąg zajętości.
    let until = current.end;
    for (const b of own) if (b.start <= until && b.end > until) until = b.end;
    return { kind: "busy_until", until };
  }
  const next = own.find((b) => b.start > now);
  return next ? { kind: "free_until", until: next.start } : { kind: "free" };
}

export function conflicts(busy: Busy[], vehicleId: string, start: Date, end: Date): Busy[] {
  return busy.filter((b) => b.vehicleId === vehicleId && b.start < end && start < b.end);
}

export type DayBlock = { start: Date; end: Date; left: number; width: number; clippedStart: boolean; clippedEnd: boolean };

// Bloki zajętości w obrębie doby [dayStart, dayEnd) jako procent szerokości osi. Oś to rzeczywisty czas doby,
// więc w dniu zmiany czasu (23 h albo 25 h) bloki stoją we właściwych miejscach.
export function dayBlocks(busy: Busy[], vehicleId: string, dayStart: Date, dayEnd: Date): DayBlock[] {
  const span = dayEnd.getTime() - dayStart.getTime();
  return conflicts(busy, vehicleId, dayStart, dayEnd)
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map((b) => {
      const from = Math.max(b.start.getTime(), dayStart.getTime());
      const to = Math.min(b.end.getTime(), dayEnd.getTime());
      return {
        start: b.start,
        end: b.end,
        left: ((from - dayStart.getTime()) / span) * 100,
        width: ((to - from) / span) * 100,
        clippedStart: b.start < dayStart,
        clippedEnd: b.end > dayEnd,
      };
    });
}

// Pozycja chwili na osi doby (procent) albo null, gdy chwila jest poza dobą.
export function dayPosition(instant: Date, dayStart: Date, dayEnd: Date): number | null {
  if (instant < dayStart || instant >= dayEnd) return null;
  return ((instant.getTime() - dayStart.getTime()) / (dayEnd.getTime() - dayStart.getTime())) * 100;
}

export function sameRange(a: Busy, b: Busy): boolean {
  return a.vehicleId === b.vehicleId && a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();
}
