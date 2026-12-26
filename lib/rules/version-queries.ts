import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";

// Wersje reguł dla ekranu admina (D-051, D-052): sesja użytkownika, RLS (admin i księgowość).

type Supabase = Awaited<ReturnType<typeof createClient>>;

const Row = z.object({
  rule_code: z.string(),
  version: z.number().int(),
  params: z.record(z.string(), z.number()),
  comment: z.string(),
  created_at: z.string(),
  author: z.object({ display_name: z.string().nullable(), email: z.string() }).nullable(),
});

export type RuleVersionRow = {
  ruleCode: string;
  version: number;
  params: Record<string, number>;
  comment: string;
  createdAt: Date;
  author: string | null;
};

export async function listRuleVersions(supabase: Supabase, code?: string): Promise<RuleVersionRow[]> {
  let query = supabase
    .from("rule_versions")
    .select("rule_code, version, params, comment, created_at, author:profiles!rule_versions_created_by_fkey(display_name, email)")
    .order("rule_code")
    .order("version", { ascending: false });
  if (code) query = query.eq("rule_code", code);
  const { data, error } = await query;
  const parsed = z.array(Row).safeParse(data);
  if (error || !parsed.success) {
    console.error("rule versions failed", { code: error?.code ?? "parse" });
    throw new Error("Nie udało się pobrać wersji reguł.");
  }
  return parsed.data.map((r) => ({
    ruleCode: r.rule_code,
    version: r.version,
    params: r.params,
    comment: r.comment,
    createdAt: new Date(r.created_at),
    author: r.author ? (r.author.display_name ?? r.author.email) : null,
  }));
}

// Aktywna = najwyższa wersja reguły.
export function activeVersions(rows: readonly RuleVersionRow[]): Map<string, RuleVersionRow> {
  const out = new Map<string, RuleVersionRow>();
  for (const r of rows) if (!out.has(r.ruleCode) || out.get(r.ruleCode)!.version < r.version) out.set(r.ruleCode, r);
  return out;
}
