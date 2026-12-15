import type { ReservationStatus } from "./queries";

// Stan rezerwacji do wyświetlenia i dostępna akcja. Te same okna czasowe co w funkcjach check_out i check_in
// (migracja F4); baza i tak sprawdza je ponownie przy zapisie.

export const CHECKOUT_EARLY_MS = 15 * 60_000;
// D-040: rezerwacja „rozpoczęta” od 30 min przed początkiem (tolerancja pokrycia zdarzeń); anulowanie wtedy ją
// zwalnia (skraca), a nie anuluje.
export const STARTED_MARGIN_MS = 30 * 60_000;

export function isStarted(start: Date, now: Date): boolean {
  return now.getTime() >= start.getTime() - STARTED_MARGIN_MS;
}

export type Phase =
  | "upcoming" // zarezerwowana, odbiór jeszcze niemożliwy
  | "ready" // można odebrać auto
  | "missed" // minęła bez odbioru
  | "in_use"
  | "overdue" // wydana, po końcu rezerwacji
  | "returned"
  | "cancelled"
  | "released"; // D-041: zwolniona przez osobę (skrócona zamiast anulowana), bez odbioru

export type Action = "check_out" | "check_in" | "cancel";

export function reservationPhase(status: ReservationStatus, start: Date, end: Date, now: Date, releasedAt: Date | null = null): Phase {
  switch (status) {
    case "booked":
      if (releasedAt) return "released"; // baza: check_out odmawia (FG019)
      if (now.getTime() >= end.getTime()) return "missed";
      return now.getTime() >= start.getTime() - CHECKOUT_EARLY_MS ? "ready" : "upcoming";
    case "in_use":
      return now.getTime() >= end.getTime() ? "overdue" : "in_use";
    case "returned":
      return "returned";
    case "cancelled":
      return "cancelled";
  }
}

export function phaseActions(phase: Phase): Action[] {
  switch (phase) {
    case "upcoming":
      return ["cancel"];
    case "ready":
      return ["check_out", "cancel"];
    // D-039: zakończonej rezerwacji nie anuluje nikt (baza: FG012), więc bez przycisku.
    case "missed":
      return [];
    case "in_use":
    case "overdue":
      return ["check_in"];
    case "returned":
    case "cancelled":
    case "released":
      return [];
  }
}

export const PHASE_LABELS: Record<Phase, string> = {
  upcoming: "Zarezerwowana",
  ready: "Do odebrania",
  missed: "Nieodebrana",
  in_use: "W użyciu",
  overdue: "Po terminie",
  returned: "Zwrócona",
  cancelled: "Anulowana",
  released: "Zwolniona",
};

export type Tone = "accent" | "ok" | "warn" | "danger" | "muted";

export const PHASE_TONES: Record<Phase, Tone> = {
  upcoming: "accent",
  ready: "accent",
  missed: "muted",
  in_use: "warn",
  overdue: "danger",
  returned: "ok",
  cancelled: "muted",
  released: "muted",
};
