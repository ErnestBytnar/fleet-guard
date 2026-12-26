import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { addMonths, monthBounds, warsawMonth } from "@/lib/time";
import type { HealthInput } from "./checks";

// Dane do panelu „Zdrowie danych” (D-059) sesją admina (RLS: fuel_imports, sync_runs, rule_runs czyta admin).
type Supabase = Awaited<ReturnType<typeof createClient>>;

function fail(what: string, error: { code?: string } | null): never {
  console.error(`health: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

const date = z.string().transform((s) => new Date(s));

export async function loadHealth(supabase: Supabase, now: Date, tessieEnabled: boolean): Promise<HealthInput> {
  const month = addMonths(warsawMonth(now), -1);
  const [start, end] = monthBounds(month);
  const [imp, sync, cronSync, cronRules, rules, usages, fuel, vehicles] = await Promise.all([
    supabase.from("fuel_imports").select("imported_at, file_name, rows_inserted, rows_rejected").order("imported_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("sync_runs").select("run_at, status, trigger, error_code").order("run_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("sync_runs").select("run_at, status").eq("trigger", "cron").order("run_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("rule_runs").select("finished_at, status").eq("trigger", "cron").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("rule_runs").select("finished_at, status, trigger, inserted, error_code").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
    supabase
      .from("vehicle_usages")
      .select("reservation:reservations!inner(vehicle_id)")
      .gte("checked_out_at", start.toISOString())
      .lt("checked_out_at", end.toISOString())
      .limit(5000),
    supabase.from("fuel_transactions").select("vehicle_id").gte("occurred_at", start.toISOString()).lt("occurred_at", end.toISOString()).limit(20000),
    supabase.from("vehicles").select("id, name, plate, kind"),
  ]);
  for (const [what, r] of [["imports", imp], ["sync", sync], ["cron", cronSync], ["cron rules", cronRules], ["rules", rules], ["usages", usages], ["fuel", fuel], ["vehicles", vehicles]] as const) {
    if (r.error) fail(what, r.error);
  }

  const i = z.object({ imported_at: date, file_name: z.string(), rows_inserted: z.number(), rows_rejected: z.number() }).nullable().parse(imp.data);
  const s = z.object({ run_at: date, status: z.string(), trigger: z.string(), error_code: z.string().nullable() }).nullable().parse(sync.data);
  const cs = z.object({ run_at: date, status: z.string() }).nullable().parse(cronSync.data);
  const cr = z.object({ finished_at: date, status: z.string() }).nullable().parse(cronRules.data);
  const r = z.object({ finished_at: date, status: z.string(), trigger: z.string(), inserted: z.number(), error_code: z.string().nullable() }).nullable().parse(rules.data);
  const cronCandidates = [cs && { at: cs.run_at, ok: cs.status === "ok" }, cr && { at: cr.finished_at, ok: cr.status === "ok" }].filter((c): c is { at: Date; ok: boolean } => !!c);
  const lastCron = cronCandidates.sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;

  const cars = z.array(z.object({ id: z.guid(), name: z.string(), plate: z.string(), kind: z.enum(["ice", "ev"]) })).parse(vehicles.data ?? []);
  const used = new Set(z.array(z.object({ reservation: z.object({ vehicle_id: z.guid() }) })).parse(usages.data ?? []).map((u) => u.reservation.vehicle_id));
  const fueled = new Set(z.array(z.object({ vehicle_id: z.guid() })).parse(fuel.data ?? []).map((t) => t.vehicle_id));
  const missing = cars.filter((c) => c.kind === "ice" && used.has(c.id) && !fueled.has(c.id)).map((c) => `${c.name} ${c.plate}`);

  return {
    now,
    lastImport: i && { at: i.imported_at, fileName: i.file_name, inserted: i.rows_inserted, rejected: i.rows_rejected },
    tessieEnabled,
    lastSync: s && { at: s.run_at, status: s.status, trigger: s.trigger, errorCode: s.error_code },
    lastCron,
    lastRuleRun: r && { at: r.finished_at, ok: r.status === "ok", trigger: r.trigger, inserted: r.inserted, errorCode: r.error_code },
    missingImports: { month, vehicles: missing },
  };
}
