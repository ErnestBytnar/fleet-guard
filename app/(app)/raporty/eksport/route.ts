import { z } from "zod";
import { listAlerts } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { csvResponse } from "@/lib/csv/export";
import { zipStore } from "@/lib/csv/zip";
import { listReservations, listTransactions } from "@/lib/fuel/queries";
import { COST_VIEWS, costPeriod, costView, loadCostData, monthPeriod, type CostPeriod } from "@/lib/reports/costs";
import { alertsCsv, costViewCsv, EXPORT_KINDS, reservationsCsv, transactionsCsv, type ExportKind } from "@/lib/reports/exports";
import { createClient } from "@/lib/supabase/server";
import { loadUtilization, utilizationCsv } from "@/lib/reports/utilization";
import { isLocalMonth } from "@/lib/time";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const Kind = z.enum([...EXPORT_KINDS, "koszty", "wykorzystanie", "paczka"]);

function badRequest(): Response {
  return new Response("Niepoprawne parametry eksportu.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

// Okres: od–do (daty lokalne, F-7: jeden okres na całej stronie raportów). Stary parametr miesiac (zakładki
// i linki sprzed zmiany) zamieniamy na od–do tego miesiąca.
function periodOf(params: Record<string, string>): CostPeriod | { error: string } {
  if (params.miesiac !== undefined && params.od === undefined && params.do === undefined) {
    if (!isLocalMonth(params.miesiac)) return { error: "miesiac" };
    const month = monthPeriod(params.miesiac, new Date());
    return costPeriod(month.from, month.to, new Date());
  }
  return costPeriod(params.od, params.do, new Date());
}

async function csvOf(supabase: Supabase, kind: ExportKind, period: CostPeriod): Promise<string> {
  if (kind === "transakcje") return transactionsCsv(await listTransactions(supabase, period.start, period.end));
  if (kind === "rezerwacje") return reservationsCsv(await listReservations(supabase, period.start, period.end));
  return alertsCsv(await listAlerts(supabase, { from: period.start, to: period.end, limit: 50_000, complete: true }));
}

// Eksport CSV za okres (Europe/Warsaw) dla admina i księgowości, sesją użytkownika: RLS decyduje o danych,
// kontrola roli tutaj daje czytelną odmowę. Plik przez lib/csv/export (neutralizacja formuł, BOM, średnik).
// rodzaj=paczka: wszystkie pliki okresu w jednym ZIP (zamknięcie miesiąca).
export async function GET(request: Request): Promise<Response> {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") {
    return new Response("Brak uprawnień do eksportu.", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const kind = Kind.safeParse(params.rodzaj);
  const period = periodOf(params);
  if (!kind.success || "error" in period) return badRequest();
  const supabase = await createClient();
  const suffix = `${period.from}-${period.to}`;

  // D-044, D-045: koszty w widoku osoba-auto, osoba, auto albo uzycia.
  if (kind.data === "koszty") {
    const view = z.enum(COST_VIEWS).catch("osoba-auto").parse(params.widok);
    const data = await loadCostData(supabase, period.start, period.end);
    return csvResponse(`fleet-guard-koszty-${view}-${suffix}.csv`, costViewCsv(costView(view, data)));
  }

  // D-057: wykorzystanie floty (dni robocze bez świąt).
  if (kind.data === "wykorzystanie") {
    const costs = await loadCostData(supabase, period.start, period.end);
    const { rows } = await loadUtilization(supabase, period, costs);
    return csvResponse(`fleet-guard-wykorzystanie-${suffix}.csv`, utilizationCsv(rows));
  }

  if (kind.data === "paczka") {
    const [costs, ...csvs] = await Promise.all([
      loadCostData(supabase, period.start, period.end),
      ...EXPORT_KINDS.map((k) => csvOf(supabase, k, period)),
    ]);
    const zip = zipStore([
      ...EXPORT_KINDS.map((k, i) => ({ name: `${k}-${suffix}.csv`, content: csvs[i]! })),
      ...COST_VIEWS.map((v) => ({ name: `koszty-${v}-${suffix}.csv`, content: costViewCsv(costView(v, costs)) })),
      { name: `wykorzystanie-${suffix}.csv`, content: utilizationCsv((await loadUtilization(supabase, period, costs)).rows) },
    ]);
    return new Response(zip, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="fleet-guard-${suffix}.zip"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return csvResponse(`fleet-guard-${kind.data}-${suffix}.csv`, await csvOf(supabase, kind.data, period));
}
