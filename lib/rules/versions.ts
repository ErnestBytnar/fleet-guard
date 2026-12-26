import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRuleParams, type RuleVersion, type RuleVersions } from "./params";
import { RULES } from "./registry";

// Aktywne wersje reguł z public.rule_versions (D-051): najwyższa wersja każdej reguły. Bez `server-only`: czyta też
// test API kluczem secret. Progi w bazie niezgodne z opisem reguły w kodzie = błąd (silnik nie liczy z domysłem).

export async function loadRuleVersions(client: SupabaseClient): Promise<RuleVersions> {
  const { data, error } = await client.from("rule_versions").select("rule_code, version, params").order("version", { ascending: false });
  if (error) throw new Error(`rule_versions: ${error.code ?? "?"}`);
  const out: Record<string, RuleVersion> = {};
  for (const row of (data ?? []) as { rule_code: string; version: number; params: unknown }[]) {
    if (out[row.rule_code]) continue;
    const rule = RULES.find((r) => r.code === row.rule_code);
    if (!rule) continue;
    const params = parseRuleParams(rule.params, row.params);
    if (!params || !Number.isInteger(row.version) || row.version < 1) throw new Error(`rule_versions: progi ${row.rule_code} v${row.version} niezgodne z regułą`);
    out[row.rule_code] = { version: row.version, params };
  }
  return out;
}
