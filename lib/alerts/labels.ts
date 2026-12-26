import type { Tone } from "@/lib/reservations/status";
import type { AlertStatus } from "./queries";

export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = { open: "Otwarty", closed: "Zamknięty" };
export const ALERT_STATUS_TONES: Record<AlertStatus, Tone> = { open: "warn", closed: "muted" };

// Waga sygnału z analizy §4: R-03 to słaby sygnał (zima, krótkie trasy); pozostałe wskazują konkretne zdarzenie.
export const LOW_WEIGHT_RULES = new Set(["R-03"]);

// Błędy close_alert (migracja F2) → komunikat. 42501 dla admina oznacza, że alert go dotyczy (Z-07).
const CLOSE_ERRORS: Record<string, string> = {
  "22023": "Komentarz musi mieć od 10 do 2000 znaków.",
  P0002: "Ten alert jest już zamknięty.",
  "42501": "Alert dotyczy Ciebie: zamknąć go musi inny administrator.",
  FG033: "Alert ma nieprzeczytane wyjaśnienie osoby powiązanej. Przeczytaj je i zaznacz potwierdzenie.",
};

export function closeErrorMessage(code: string | undefined): string {
  return (code && CLOSE_ERRORS[code]) || "Nie udało się zamknąć alertu. Spróbuj ponownie za chwilę.";
}
