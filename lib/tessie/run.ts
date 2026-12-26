import "server-only";
import { runRules } from "@/lib/rules/engine";
import { createAdminClient } from "@/lib/supabase/admin";
import { createTessieClient } from "./client";
import { tessieConfig } from "./config";
import { syncTessie, type SyncRun, type SyncTrigger } from "./sync";

// Synchronizacja wołana przez cron (app/api/cron/tessie-sync) i przycisk admina (/tessie), a po niej reguły
// (alerty Tesli: R-05, R-06, R-07). Ponowne uruchomienie jest bezpieczne: upsert po external_id i dedupe_key alertów.

const SYNC_BUDGET_MS = 40_000;

export type TessieRunResult =
  | { ok: true; run: SyncRun; alertsNew: number | null }
  | { ok: false; reason: "not_configured" | "sync_failed" | "failed"; code?: string };

export async function runTessieSync(trigger: SyncTrigger): Promise<TessieRunResult> {
  let config: ReturnType<typeof tessieConfig>;
  try {
    config = tessieConfig();
  } catch {
    // Np. tryb mock bez poprawnego NEXT_PUBLIC_SITE_URL (przegląd F7, L5): brak konfiguracji, nie błąd 500.
    config = null;
  }
  // Klucz secret: dane Tesli dotyczą wszystkich rezerwacji (przypisanie przejazdu do rezerwacji innej osoby),
  // a zapis do tabel Tesli ma wyłącznie public.record_tessie_sync() z EXECUTE dla service_role. Sesja admina
  // nie może tego zrobić: dane z auta nie powstają ani nie znikają z ręki użytkownika (Z-07).
  const db = createAdminClient();
  if (!config || !db) return { ok: false, reason: "not_configured" };

  try {
    // Budżet 40 s na pobranie z Tessie (cron i akcja mają maxDuration 60 s): zostaje czas na zapis i reguły.
    const client = createTessieClient({ baseUrl: config.baseUrl, token: config.token, deadline: Date.now() + SYNC_BUDGET_MS });
    const result = await syncTessie({ client, db, vin: config.vin, company: config.company, odometerUnit: config.odometerUnit }, trigger);
    if (!result.ok) {
      console.warn("Tessie: synchronizacja nieudana", { code: result.code, mode: config.mode });
      return { ok: false, reason: "sync_failed", code: result.code };
    }
    const rules = await runRules(trigger.trigger === "cron" ? "cron" : "tessie");
    return { ok: true, run: result.run, alertsNew: rules.ok ? rules.inserted : null };
  } catch (error) {
    // Tylko komunikat błędu (kod PostgREST albo Tessie), bez danych i bez tokenu.
    console.error("Tessie:", error instanceof Error ? error.message : "nieznany błąd");
    return { ok: false, reason: "failed" };
  }
}
