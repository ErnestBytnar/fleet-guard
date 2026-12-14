// Teksty interfejsu dla historii synchronizacji z Tessie (/tessie). Kody błędów są krótkie i bez szczegółów
// technicznych (lib/tessie/client.ts, public.record_tessie_sync).

export const SYNC_ERROR_LABELS: Record<string, string> = {
  unauthorized: "Tessie odrzuciło token (wygasł albo został wymieniony).",
  not_found: "Tessie nie zna tego auta (sprawdź VIN).",
  rate_limited: "Tessie ogranicza liczbę zapytań; kolejna próba przy następnej synchronizacji.",
  server_error: "Tessie chwilowo nie odpowiada poprawnie.",
  network: "Brak połączenia z Tessie.",
  timeout: "Tessie nie odpowiedziało na czas.",
  http_error: "Tessie odrzuciło zapytanie.",
  invalid_response: "Odpowiedź Tessie ma nieoczekiwany format.",
  unknown_vin: "Żadne aktywne auto w Fleet Guard nie ma VIN-u z konfiguracji Tessie.",
  rejected_batch: "Baza odrzuciła dane z Tessie (wartości spoza zakresu albo identyfikator innego auta).",
  unexpected: "Nieoczekiwany błąd synchronizacji.",
};

export function syncErrorLabel(code: string | null): string {
  return (code && SYNC_ERROR_LABELS[code]) || "Synchronizacja nie powiodła się.";
}

export const ODOMETER_STATUS_LABELS: Record<string, string> = {
  none: "brak odczytu",
  recorded: "zapisany",
  unchanged: "bez zmian",
  rejected: "odrzucony (niższy niż zapisany albo zbyt duży przyrost)",
};

export const TRIGGER_LABELS: Record<string, string> = { cron: "automatycznie", manual: "ręcznie" };
