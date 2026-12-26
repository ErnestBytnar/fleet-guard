import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { monthBounds, type LocalMonth } from "@/lib/time";
import { loadFacts } from "./facts";
import type { RuleParams, RuleVersion } from "./params";
import { defaultParams } from "./params";
import { evaluate, ruleByCode } from "./registry";
import type { VehicleFacts } from "./types";
import { loadRuleVersions } from "./versions";
import { diffDrafts, overlaps, type WhatIfDiff } from "./what-if";

// Podgląd „co jeśli” na historii (D-052). Tylko odczyt: niczego nie zapisuje (bez record_alerts). Kontrolę roli
// (admin) robi strona przed wywołaniem; ta funkcja jej nie zastępuje.

export type WhatIfResult =
  | { ok: true; active: RuleVersion; diff: WhatIfDiff; vehicles: Map<string, VehicleFacts> }
  | { ok: false; reason: "not_configured" | "failed" };

export async function runWhatIf(code: string, params: RuleParams, from: LocalMonth, to: LocalMonth, now: Date = new Date()): Promise<WhatIfResult> {
  const rule = ruleByCode(code);
  // Klucz secret: reguły liczą na danych wszystkich osób, tak jak silnik (lib/rules/engine.ts); sesja admina nie
  // widzi wszystkich kolumn potrzebnych regułom w jednym zapytaniu, a podgląd ma dawać dokładnie wynik silnika.
  const admin = createAdminClient();
  if (!rule) return { ok: false, reason: "failed" };
  if (!admin) return { ok: false, reason: "not_configured" };
  try {
    const [start] = monthBounds(from);
    const [, end] = monthBounds(to);
    const asOf = end.getTime() < now.getTime() ? end : now;
    const [facts, versions] = await Promise.all([loadFacts(admin, start, asOf), loadRuleVersions(admin)]);
    const active = versions[code] ?? { version: 1, params: defaultParams(rule.params) };
    const inPeriod = (d: Parameters<typeof overlaps>[0]) => overlaps(d, start, end);
    const current = evaluate(facts, [rule], { [code]: active }).filter(inPeriod);
    const proposed = evaluate(facts, [rule], { [code]: { version: active.version + 1, params } }).filter(inPeriod);
    return { ok: true, active, diff: diffDrafts(current, proposed), vehicles: new Map(facts.vehicles.map((v) => [v.id, v])) };
  } catch (error) {
    console.error("Podgląd reguły:", error instanceof Error ? error.message : "nieznany błąd");
    return { ok: false, reason: "failed" };
  }
}
