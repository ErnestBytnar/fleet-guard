import { z } from "zod";
import { listAlertExplanations } from "@/lib/alerts/explanations";
import { getAlert, getAlertSources } from "@/lib/alerts/queries";
import { RULE_TITLES, ruleByCode } from "@/lib/rules/registry";
import type { createClient } from "@/lib/supabase/server";
import { buildTimeline } from "@/lib/timeline/build";
import { loadTimeline } from "@/lib/timeline/queries";
import { CASE_MAX_ALERTS, type CaseInfo, type CaseNote, type Dossier, type DossierAlert } from "./dossier";

// Teczki spraw (D-055), sesją admina: RLS wpuszcza tylko admina, inne role dostają puste listy.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const Person = z.object({ display_name: z.string().nullable(), email: z.string() }).nullable();
const name = (p: z.infer<typeof Person>) => (p ? (p.display_name ?? p.email) : "konto usunięte");
const date = z.string().transform((s) => new Date(s));
const optDate = z.string().nullable().transform((s) => (s ? new Date(s) : null));

function fail(what: string, error: { code?: string } | null): never {
  console.error(`cases: ${what} failed`, { code: error?.code ?? "parse" });
  throw new Error(`Nie udało się pobrać danych (${what}).`);
}

const CaseRow = z
  .object({
    id: z.guid(),
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(["open", "closed"]),
    created_at: date,
    closed_at: optDate,
    author: Person,
    closer: Person,
    alerts: z.array(z.object({ count: z.number() })).optional(),
  })
  .transform(
    (r): CaseInfo & { alertCount: number } => ({
      id: r.id,
      title: r.title,
      description: r.description,
      status: r.status,
      createdAt: r.created_at,
      createdBy: name(r.author),
      closedAt: r.closed_at,
      closedBy: r.closer ? name(r.closer) : null,
      alertCount: r.alerts?.[0]?.count ?? 0,
    }),
  );
export type CaseListItem = z.infer<typeof CaseRow>;

const CASE_COLUMNS =
  "id, title, description, status, created_at, closed_at, author:profiles!cases_created_by_fkey(display_name, email), " +
  "closer:profiles!cases_closed_by_fkey(display_name, email), alerts:case_alerts(count)";

export async function listCases(supabase: Supabase): Promise<CaseListItem[]> {
  const { data, error } = await supabase.from("cases").select(CASE_COLUMNS).order("status", { ascending: false }).order("created_at", { ascending: false }).limit(500);
  if (error) fail("cases", error);
  const parsed = z.array(CaseRow).safeParse(data ?? []);
  if (!parsed.success) fail("cases", null);
  return parsed.data;
}

export async function listOpenCases(supabase: Supabase): Promise<{ id: string; title: string }[]> {
  const { data, error } = await supabase.from("cases").select("id, title").eq("status", "open").order("created_at", { ascending: false }).limit(200);
  if (error) fail("open cases", error);
  return z.array(z.object({ id: z.guid(), title: z.string() })).parse(data ?? []);
}

const CaseAlertRow = z.object({ id: z.guid(), alert_id: z.guid(), added_at: date });
const NoteRow = z.object({ id: z.guid(), body: z.string(), created_at: date, author: Person });
const ExportRow = z.object({
  id: z.guid(),
  export_no: z.number().int(),
  generated_at: date,
  sha256: z.string().nullable(),
  pages: z.number().int().nullable(),
  author: Person,
});
export type CaseExport = { id: string; no: number; generatedAt: Date; sha256: string | null; pages: number | null; generatedBy: string };

export type CaseDetail = {
  case: CaseInfo;
  alertLinks: { id: string; alertId: string; addedAt: Date }[];
  notes: CaseNote[];
  exports: CaseExport[];
};

const toExport = (r: z.infer<typeof ExportRow>): CaseExport => ({
  id: r.id,
  no: r.export_no,
  generatedAt: r.generated_at,
  sha256: r.sha256,
  pages: r.pages,
  generatedBy: name(r.author),
});

export async function getCase(supabase: Supabase, id: string): Promise<CaseDetail | null> {
  const [c, links, notes, exports] = await Promise.all([
    supabase.from("cases").select(CASE_COLUMNS).eq("id", id).maybeSingle(),
    supabase.from("case_alerts").select("id, alert_id, added_at").eq("case_id", id).order("added_at").limit(CASE_MAX_ALERTS + 1),
    supabase.from("case_notes").select("id, body, created_at, author:profiles!case_notes_created_by_fkey(display_name, email)").eq("case_id", id).order("created_at").limit(1000),
    supabase.from("case_exports").select("id, export_no, generated_at, sha256, pages, author:profiles!case_exports_generated_by_fkey(display_name, email)").eq("case_id", id).order("export_no", { ascending: false }).limit(200),
  ]);
  if (c.error) fail("case", c.error);
  if (!c.data) return null;
  if (links.error || notes.error || exports.error) fail("case details", links.error ?? notes.error ?? exports.error);
  const info = CaseRow.parse(c.data);
  return {
    case: info,
    alertLinks: z.array(CaseAlertRow).parse(links.data ?? []).map((l) => ({ id: l.id, alertId: l.alert_id, addedAt: l.added_at })),
    notes: z.array(NoteRow).parse(notes.data ?? []).map((n) => ({ id: n.id, body: n.body, author: name(n.author), createdAt: n.created_at })),
    exports: z.array(ExportRow).parse(exports.data ?? []).map(toExport),
  };
}

// Sprawa, w której alert jest otwarty (najwyżej jedna, pilnuje baza), i wszystkie sprawy z tym alertem.
export async function casesOfAlert(supabase: Supabase, alertId: string): Promise<{ id: string; title: string; status: "open" | "closed" }[]> {
  const { data, error } = await supabase.from("case_alerts").select("case:cases!inner(id, title, status)").eq("alert_id", alertId).limit(50);
  if (error) fail("cases of alert", error);
  return z
    .array(z.object({ case: z.object({ id: z.guid(), title: z.string(), status: z.enum(["open", "closed"]) }) }))
    .parse(data ?? [])
    .map((r) => r.case);
}

export async function findExportBySha(supabase: Supabase, sha256: string): Promise<(CaseExport & { caseId: string; caseTitle: string }) | null> {
  const { data, error } = await supabase
    .from("case_exports")
    .select("id, export_no, generated_at, sha256, pages, author:profiles!case_exports_generated_by_fkey(display_name, email), case:cases!inner(id, title)")
    .eq("sha256", sha256)
    .maybeSingle();
  if (error) fail("export by sha", error);
  if (!data) return null;
  const row = ExportRow.extend({ case: z.object({ id: z.guid(), title: z.string() }) }).parse(data);
  return { ...toExport(row), caseId: row.case.id, caseTitle: row.case.title };
}

const DAY = 24 * 3600 * 1000;

// Dane do PDF: alerty sprawy z danymi źródłowymi, wyjaśnieniami i osią czasu okresu alertu ±1 dzień (bez dziennika).
export async function loadDossierAlerts(supabase: Supabase, alertIds: string[]): Promise<DossierAlert[]> {
  const out: DossierAlert[] = [];
  for (const id of alertIds.slice(0, CASE_MAX_ALERTS)) {
    const alert = await getAlert(supabase, id);
    if (!alert) continue;
    const [sources, explanations, timeline] = await Promise.all([
      getAlertSources(supabase, alert.evidence),
      listAlertExplanations(supabase, alert.id),
      loadTimeline(supabase, alert.vehicle.id, new Date(alert.start.getTime() - DAY), new Date(alert.end.getTime() + DAY), false),
    ]);
    out.push({
      alert,
      title: RULE_TITLES[alert.ruleCode] ?? alert.ruleCode,
      params: ruleByCode(alert.ruleCode)?.params ?? [],
      sources,
      explanations,
      timeline: timeline ? buildTimeline(timeline.input) : [],
      timelineTruncated: timeline?.truncated ?? false,
    });
  }
  return out;
}

export async function loadDossier(supabase: Supabase, detail: CaseDetail, exp: { no: number; generatedAt: Date; generatedBy: string }): Promise<Dossier> {
  return {
    case: detail.case,
    export: exp,
    notes: detail.notes,
    alerts: await loadDossierAlerts(supabase, detail.alertLinks.map((l) => l.alertId)),
  };
}
