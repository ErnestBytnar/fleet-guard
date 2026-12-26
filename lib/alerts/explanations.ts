import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { parseTstzRange } from "@/lib/time";

// Wyjaśnienia osób powiązanych z alertem (D-054). Pracownik czyta swoje alerty tylko przez public.my_alerts()
// (maskowanie w bazie: bez dowodów, opisu i nazwisk innych osób); admin czyta wyjaśnienia z tabeli (RLS).

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const EXPLANATION_MAX = 1000;

const MyAlertRow = z
  .object({
    alert_id: z.guid(),
    rule_code: z.string(),
    vehicle_name: z.string(),
    vehicle_plate: z.string(),
    period: z.string().transform((raw) => parseTstzRange(raw)),
    status: z.enum(["open", "closed"]),
    created_at: z.string().transform((s) => new Date(s)),
    basis: z.string(),
    others_count: z.number().int(),
    body: z.string().nullable(),
    body_updated_at: z.string().nullable().transform((s) => (s ? new Date(s) : null)),
  })
  .transform((r) => ({
    alertId: r.alert_id,
    ruleCode: r.rule_code,
    vehicle: `${r.vehicle_name} ${r.vehicle_plate}`,
    start: r.period.start,
    end: r.period.end,
    status: r.status,
    createdAt: r.created_at,
    basis: r.basis,
    othersCount: r.others_count,
    body: r.body,
    bodyUpdatedAt: r.body_updated_at,
  }));
export type MyAlert = z.infer<typeof MyAlertRow>;

export function explanationBadge(a: Pick<MyAlert, "status" | "body">): { tone: "warn" | "ok" | "muted"; label: string } {
  if (a.status === "closed") return { tone: "muted", label: "zamknięty" };
  return a.body ? { tone: "ok", label: "wyjaśnione" } : { tone: "warn", label: "możesz wyjaśnić" };
}

function fail(what: string, error: { code?: string } | null): never {
  console.error(`explanations: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

export async function listMyAlerts(supabase: Supabase): Promise<MyAlert[]> {
  const { data, error } = await supabase.rpc("my_alerts");
  if (error) fail("my alerts", error);
  const parsed = z.array(MyAlertRow).safeParse(data ?? []);
  if (!parsed.success) fail("my alerts", null);
  return parsed.data;
}

const ExplanationRow = z.object({
  id: z.guid(),
  user_id: z.guid(),
  body: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  seen_at: z.string().nullable(),
  author: z.object({ display_name: z.string().nullable(), email: z.string() }).nullable(),
});
// updatedAtRaw: znacznik z bazy bez utraty mikrosekund (D-061): wersja pokazana adminowi przy potwierdzeniu.
export type AlertExplanation = { id: string; userId: string; author: string; body: string; createdAt: Date; updatedAt: Date; updatedAtRaw: string; seen: boolean };

// Dla admina (RLS: autor i admin; księgowość dostaje pustą listę).
export async function listAlertExplanations(supabase: Supabase, alertId: string): Promise<AlertExplanation[]> {
  const { data, error } = await supabase
    .from("alert_explanations")
    .select("id, user_id, body, created_at, updated_at, seen_at, author:profiles!alert_explanations_user_id_fkey(display_name, email)")
    .eq("alert_id", alertId)
    .order("created_at");
  if (error) fail("explanations", error);
  const parsed = z.array(ExplanationRow).safeParse(data ?? []);
  if (!parsed.success) fail("explanations", null);
  return parsed.data.map((r) => ({
    id: r.id,
    userId: r.user_id,
    author: r.author ? (r.author.display_name ?? r.author.email) : "konto usunięte",
    body: r.body,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
    updatedAtRaw: r.updated_at,
    seen: r.seen_at !== null,
  }));
}

// Najnowsza pokazana wersja wyjaśnień (D-061, N-2): baza odrzuci potwierdzenie, jeśli później ktoś zmienił treść.
export function seenThrough(explanations: AlertExplanation[]): string | null {
  let latest: AlertExplanation | null = null;
  for (const e of explanations) if (!latest || e.updatedAt.getTime() >= latest.updatedAt.getTime()) latest = e;
  return latest?.updatedAtRaw ?? null;
}

export const SEEN_THROUGH = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:\d{2})?)$/;
