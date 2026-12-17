import { z } from "zod";
import { listAlerts } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { csvResponse } from "@/lib/csv/export";
import { listReservations, listTransactions } from "@/lib/fuel/queries";
import { COST_VIEWS, costPeriod, costView, loadCostData } from "@/lib/reports/costs";
import { alertsCsv, costViewCsv, EXPORT_KINDS, reservationsCsv, transactionsCsv } from "@/lib/reports/exports";
import { createClient } from "@/lib/supabase/server";
import { isLocalMonth, monthBounds } from "@/lib/time";

const Query = z.object({
  rodzaj: z.enum(EXPORT_KINDS),
  miesiac: z.string().refine(isLocalMonth),
});

// Eksport CSV za miesiąc (Europe/Warsaw) dla admina i księgowości, sesją użytkownika: RLS decyduje o danych,
// kontrola roli tutaj daje czytelną odmowę. Plik przez lib/csv/export (neutralizacja formuł, BOM, średnik).
export async function GET(request: Request): Promise<Response> {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") {
    return new Response("Brak uprawnień do eksportu.", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const params = Object.fromEntries(new URL(request.url).searchParams);
  // D-044, D-045: koszty za okres od–do (daty lokalne), nie za miesiąc; widok: osoba-auto, osoba, auto, uzycia.
  if (params.rodzaj === "koszty") {
    const period = costPeriod(params.od, params.do, new Date());
    const view = z.enum(COST_VIEWS).catch("osoba-auto").parse(params.widok);
    if ("error" in period) {
      return new Response("Niepoprawne parametry eksportu.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    const supabase = await createClient();
    const data = await loadCostData(supabase, period.start, period.end);
    return csvResponse(`fleet-guard-koszty-${view}-${period.from}-${period.to}.csv`, costViewCsv(costView(view, data)));
  }
  const query = Query.safeParse(params);
  if (!query.success) {
    return new Response("Niepoprawne parametry eksportu.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const { rodzaj, miesiac } = query.data;
  const [from, to] = monthBounds(miesiac);
  const supabase = await createClient();

  const body =
    rodzaj === "transakcje"
      ? transactionsCsv(await listTransactions(supabase, from, to))
      : rodzaj === "rezerwacje"
        ? reservationsCsv(await listReservations(supabase, from, to))
        : alertsCsv(await listAlerts(supabase, { from, to, limit: 50_000, complete: true }));
  return csvResponse(`fleet-guard-${rodzaj}-${miesiac}.csv`, body);
}
