import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronLeftIcon, RefreshIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { ODOMETER_STATUS_LABELS, syncErrorLabel, TRIGGER_LABELS } from "@/lib/tessie/labels";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { SyncNowForm } from "./forms";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Tessie · Fleet Guard" };
// „Synchronizuj teraz” działa w tym segmencie: ten sam limit co cron (budżet pobrania 40 s, lib/tessie/run.ts).
export const maxDuration = 60;

const Query = z.object({
  zsynchronizowano: z.literal("1").optional().catch(undefined),
  alerty: z.coerce.number().int().min(-1).optional().catch(undefined),
});

const Run = z.object({
  id: z.guid(),
  trigger: z.string(),
  run_at: z.string(),
  status: z.enum(["ok", "failed"]),
  drives_new: z.number(),
  drives_existing: z.number(),
  charges_new: z.number(),
  charges_existing: z.number(),
  records_invalid: z.number(),
  odometer_km: z.coerce.number().nullable(),
  odometer_status: z.string(),
  error_code: z.string().nullable(),
});

const km = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 });

// Synchronizacja z Tessie (D-004): dzienny cron i „Synchronizuj teraz”. Historię czyta sesja admina (RLS na
// sync_runs: tylko admin); zapis robi wyłącznie serwer przez record_tessie_sync.
export default async function TessiePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const query = Query.parse(await searchParams);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sync_runs")
    .select("id, trigger, run_at, status, drives_new, drives_existing, charges_new, charges_existing, records_invalid, odometer_km, odometer_status, error_code")
    .order("run_at", { ascending: false })
    .limit(20);
  if (error) console.warn("tessie: sync_runs read failed", { code: error.code });
  const runs = z.array(Run).catch([]).parse(data ?? []);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tesla: synchronizacja z Tessie</h1>
          <p className="mt-1 text-sm text-muted">
            Przejazdy, ładowania i licznik Tesli. Automatycznie raz dziennie; po synchronizacji reguły sprawdzają dane.
            Bez współrzędnych i adresów.
          </p>
        </div>
        <SyncNowForm />
      </div>

      {query.zsynchronizowano && (
        <Notice
          tone={query.alerty !== undefined && query.alerty > 0 ? "warning" : "success"}
          title={
            query.alerty === undefined || query.alerty < 0
              ? "Synchronizacja zakończona. Reguł nie udało się uruchomić; użyj „Uruchom reguły” w Alertach."
              : query.alerty > 0
                ? `Synchronizacja zakończona: nowe alerty: ${query.alerty}.`
                : "Synchronizacja zakończona: brak nowych alertów."
          }
        />
      )}

      {runs.length === 0 ? (
        <EmptyState icon={<RefreshIcon className="size-6" />} title="Jeszcze nie było synchronizacji.">
          Po pierwszej synchronizacji (automatycznej albo „Synchronizuj teraz”) pojawi się tu historia: nowe przejazdy,
          ładowania i&nbsp;stan licznika.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Historia synchronizacji">
          {runs.map((r) => (
            <li key={r.id} className={`${cardClass} flex flex-col gap-2 p-4`}>
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium">
                  <Nums>{formatDateTime(new Date(r.run_at))}</Nums> <span className="text-sm text-muted">· {TRIGGER_LABELS[r.trigger] ?? r.trigger}</span>
                </p>
                {r.status === "ok" ? <Badge tone="ok">Zakończona</Badge> : <Badge tone="danger">Nieudana</Badge>}
              </div>
              {r.status === "ok" ? (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-xs text-faint">Przejazdy</dt>
                    <dd>
                      nowe <span className="tabular">{r.drives_new}</span> · znane <span className="tabular">{r.drives_existing}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">Ładowania</dt>
                    <dd>
                      nowe <span className="tabular">{r.charges_new}</span> · znane <span className="tabular">{r.charges_existing}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">Licznik</dt>
                    <dd>
                      {r.odometer_km !== null && (
                        <>
                          <span className="tabular">{km.format(r.odometer_km)}</span> km,{" "}
                        </>
                      )}
                      {ODOMETER_STATUS_LABELS[r.odometer_status] ?? r.odometer_status}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">Odrzucone rekordy</dt>
                    <dd className="tabular">{r.records_invalid}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-sm text-muted">{syncErrorLabel(r.error_code)}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
