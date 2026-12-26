import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { BoltIcon, CheckIcon, ChevronLeftIcon, FuelIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { listCheckedOut } from "@/lib/reservations/queries";
import { LATE_RETURN_TOLERANCE_MS } from "@/lib/rules/r09-late-return";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatRange } from "@/lib/time";
import { AdminCheckInForm } from "./forms";
import { Nums } from "@/components/ui/nums";
import { odometerRequired } from "@/lib/vehicles/odometer";

export const metadata: Metadata = { title: "Auta wydane · Fleet Guard" };

const Query = z.object({ zwrocono: z.literal("1").optional().catch(undefined) });

// Auta wydane i zwrot przez admina (admin_check_in), gdy osoba z rezerwacji nie wpisała zwrotu sama. Tylko admin.
export default async function CheckedOutPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const query = Query.parse(await searchParams);
  const supabase = await createClient();
  const rows = await listCheckedOut(supabase);
  const now = new Date();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Auta wydane</h1>
        <p className="mt-1 text-sm text-muted">
          Zwrot za osobę, która nie wpisała go sama. Zwykle zwrot wpisuje osoba z rezerwacji w „Moje”.
        </p>
      </div>

      {query.zwrocono && <Notice tone="success" title="Zwrot zapisany. Reguły sprawdzą go za chwilę (alert „Zwrot po czasie”)." />}

      {rows.length === 0 ? (
        <EmptyState tone="ok" icon={<CheckIcon className="size-6" />} title="Żadne auto nie jest teraz wydane.">
          Tu pojawi się auto odebrane i&nbsp;niezwrócone, np. gdy ktoś zapomni wpisać zwrotu.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => {
            const late = now.getTime() - r.end.getTime() > LATE_RETURN_TOLERANCE_MS;
            const own = r.userId === viewer.id;
            return (
              <li key={r.id} className={`${cardClass} flex flex-col gap-4 p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {r.vehicle.kind === "ev" ? <BoltIcon className="size-4 text-muted" /> : <FuelIcon className="size-4 text-muted" />}
                    <div>
                      <p className="font-medium">
                        {r.vehicle.name} <span className="font-mono text-xs text-faint">{r.vehicle.plate}</span>
                      </p>
                      <p className="text-sm text-muted">
                        {r.person ?? "—"} · <Nums>{formatRange(r.start, r.end, now)}</Nums>
                      </p>
                      {r.checkedOutAt && <p className="text-xs text-faint">
                          Wydane <Nums>{formatDateTime(r.checkedOutAt)}</Nums>
                        </p>}
                    </div>
                  </div>
                  {late && <Badge tone="warn">Po czasie</Badge>}
                </div>
                {own ? (
                  <Notice tone="info" title="To Twoja rezerwacja: zwrot wpisz w „Moje”." />
                ) : (
                  <AdminCheckInForm reservationId={r.id} requireKm={odometerRequired(r.vehicle.kind)} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
