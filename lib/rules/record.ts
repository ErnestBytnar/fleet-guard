import type { SupabaseClient } from "@supabase/supabase-js";
import type { VersionedDraft } from "./types";

// Szkice alertów → public.record_alerts() (tylko klient z kluczem secret; migracja F6). Zwraca liczbę nowych alertów.
// Osobny moduł bez `server-only`, żeby test API (tests/api/rules-engine.test.ts) zapisał alerty tą samą drogą.

export function toRpcPayload(drafts: VersionedDraft[]) {
  return drafts.map((d) => ({
    rule_code: d.ruleCode,
    rule_version: d.ruleVersion, // progi tej wersji kopiuje baza z rule_versions (D-051)
    vehicle_id: d.vehicleId,
    period_start: d.period.start.toISOString(),
    period_end: d.period.end.toISOString(),
    explanation: d.explanation,
    evidence: d.evidence,
    dedupe_key: d.dedupeKey,
    people: d.people.map((p) => ({ user_id: p.userId, basis: p.basis })),
  }));
}

export async function recordAlerts(client: SupabaseClient, drafts: VersionedDraft[]): Promise<number> {
  const { data, error } = await client.rpc("record_alerts", { p_alerts: toRpcPayload(drafts) });
  if (error) throw new Error(`record_alerts: ${error.code ?? "?"}`);
  return Number(data);
}
