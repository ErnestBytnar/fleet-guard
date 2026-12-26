import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { warsawMonthStart } from "@/lib/time";
import { loadFacts } from "./facts";
import { errorCodeOf } from "./run-log";
import { recordAlerts } from "./record";
import { evaluate } from "./registry";
import { loadRuleVersions } from "./versions";

// Uruchomienie reguł: fakty z bazy → czyste reguły → zapis przez public.record_alerts() z deduplikacją.
// Wołane po imporcie CSV, po zwrocie auta i przyciskiem admina „Uruchom reguły” (F7: także po synchronizacji Tessie).
// Ponowne uruchomienie na tych samych danych nie tworzy nowych alertów (dedupe_key).

// Zakres: bieżący miesiąc i trzy poprzednie (Europe/Warsaw). Reguły miesięczne (R-01, R-03) widzą pełne miesiące.
export const MONTHS_BACK = 3;

// D-059: skąd uruchomienie (rejestr public.rule_runs, panel „Zdrowie danych”).
export type RuleRunTrigger = "import" | "return" | "button" | "tessie" | "cron";

export type EngineResult =
  | { ok: true; evaluated: number; inserted: number }
  | { ok: false; reason: "not_configured" | "failed" };

export async function runRules(trigger: RuleRunTrigger, now: Date = new Date()): Promise<EngineResult> {
  // Klucz secret: reguły muszą widzieć dane wszystkich (sesja pracownika widzi tylko swoje rezerwacje, a sesja
  // admina nie może zapisywać alertów: alert nie powstaje ani nie znika z ręki osoby, której dotyczy, Z-07).
  const admin = createAdminClient();
  if (!admin) return { ok: false, reason: "not_configured" };
  const startedAt = new Date();
  let result: EngineResult;
  let errorCode: string | null = null;
  try {
    const [facts, versions] = await Promise.all([loadFacts(admin, warsawMonthStart(now, -MONTHS_BACK), now), loadRuleVersions(admin)]);
    const drafts = evaluate(facts, undefined, versions);
    const inserted = await recordAlerts(admin, drafts);
    result = { ok: true, evaluated: drafts.length, inserted };
  } catch (error) {
    // Do logów serwera tylko kod błędu (bez danych osobowych); użytkownik dostaje ogólny komunikat.
    console.error("Silnik reguł:", error instanceof Error ? error.message : "nieznany błąd");
    errorCode = errorCodeOf(error);
    result = { ok: false, reason: "failed" };
  }
  // Rejestr uruchomień (D-059): błąd zapisu rejestru nie zmienia wyniku reguł.
  const { error } = await admin.rpc("record_rule_run", {
    p_trigger: trigger,
    p_started_at: startedAt.toISOString(),
    p_evaluated: result.ok ? result.evaluated : 0,
    p_inserted: result.ok ? result.inserted : 0,
    p_status: result.ok ? "ok" : "failed",
    p_error_code: errorCode,
  });
  if (error) console.warn("Silnik reguł: rejestr uruchomień niezapisany", { code: error.code });
  return result;
}
