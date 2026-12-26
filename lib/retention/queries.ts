import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";

// Retencja (D-060) sesją admina: ustawienia, podgląd (tryb próbny) i przebiegi z crona.
type Supabase = Awaited<ReturnType<typeof createClient>>;

export const RETENTION_TABLE_LABELS: Record<string, string> = {
  fuel_transactions: "Transakcje kartą (stacja, paragon, rezerwacja)",
  tesla_drives: "Przejazdy Tesli (rezerwacja, godziny)",
  tesla_charges: "Ładowania Tesli (rezerwacja, godziny)",
  odometer_readings: "Odczyty licznika (autor)",
};

const Settings = z.object({
  enabled: z.boolean(),
  months: z.number().int(),
  comment: z.string(),
  updated_at: z.string(),
  author: z.object({ display_name: z.string().nullable(), email: z.string() }).nullable(),
});
const Preview = z.object({
  cutoff: z.string(),
  blocked: z.number(),
  tables: z.record(z.string(), z.object({ rows: z.number(), months: z.record(z.string(), z.number()) })),
});
const Run = z.object({ run_at: z.string(), months: z.number(), result: z.object({ tables: z.record(z.string(), z.object({ rows: z.number() })).optional() }) });

function fail(what: string, error: { code?: string } | null): never {
  console.error(`retention: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

export async function loadRetention(supabase: Supabase) {
  const [settings, preview, runs] = await Promise.all([
    supabase.from("retention_settings").select("enabled, months, comment, updated_at, author:profiles!retention_settings_updated_by_fkey(display_name, email)").maybeSingle(),
    supabase.rpc("retention_preview"),
    supabase.from("retention_runs").select("run_at, months, result").order("run_at", { ascending: false }).limit(10),
  ]);
  if (settings.error || !settings.data) fail("settings", settings.error);
  if (preview.error) fail("preview", preview.error);
  if (runs.error) fail("runs", runs.error);
  const s = Settings.parse(settings.data);
  const p = Preview.parse(preview.data);
  return {
    settings: { enabled: s.enabled, months: s.months, comment: s.comment, updatedAt: new Date(s.updated_at), updatedBy: s.author ? (s.author.display_name ?? s.author.email) : null },
    preview: { cutoff: new Date(p.cutoff), blocked: p.blocked, tables: p.tables },
    runs: z.array(Run).parse(runs.data ?? []).map((r) => ({
      at: new Date(r.run_at),
      months: r.months,
      rows: Object.values(r.result.tables ?? {}).reduce((sum, t) => sum + t.rows, 0),
    })),
  };
}
