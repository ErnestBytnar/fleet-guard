import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { warsawMonthStart } from "@/lib/time";
import { loadFacts } from "./facts";
import { recordAlerts } from "./record";
import { evaluate } from "./registry";
import { loadRuleVersions } from "./versions";

// Uruchomienie reguł: fakty z bazy → czyste reguły → zapis przez public.record_alerts() z deduplikacją.
// Wołane po imporcie CSV, po zwrocie auta i przyciskiem admina „Uruchom reguły” (F7: także po synchronizacji Tessie).
// Ponowne uruchomienie na tych samych danych nie tworzy nowych alertów (dedupe_key).

// Zakres: bieżący miesiąc i trzy poprzednie (Europe/Warsaw). Reguły miesięczne (R-01, R-03) widzą pełne miesiące.
export const MONTHS_BACK = 3;

export type EngineResult =
  | { ok: true; evaluated: number; inserted: number }
  | { ok: false; reason: "not_configured" | "failed" };

export async function runRules(now: Date = new Date()): Promise<EngineResult> {
  // Klucz secret: reguły muszą widzieć dane wszystkich (sesja pracownika widzi tylko swoje rezerwacje, a sesja
  // admina nie może zapisywać alertów: alert nie powstaje ani nie znika z ręki osoby, której dotyczy, Z-07).
  const admin = createAdminClient();
  if (!admin) return { ok: false, reason: "not_configured" };
  try {
    const [facts, versions] = await Promise.all([loadFacts(admin, warsawMonthStart(now, -MONTHS_BACK), now), loadRuleVersions(admin)]);
    const drafts = evaluate(facts, undefined, versions);
    const inserted = await recordAlerts(admin, drafts);
    return { ok: true, evaluated: drafts.length, inserted };
  } catch (error) {
    // Do logów serwera tylko kod błędu (bez danych osobowych); użytkownik dostaje ogólny komunikat.
    console.error("Silnik reguł:", error instanceof Error ? error.message : "nieznany błąd");
    return { ok: false, reason: "failed" };
  }
}
