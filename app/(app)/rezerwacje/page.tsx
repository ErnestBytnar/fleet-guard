import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { adminActionFor, listActiveReservations } from "@/lib/reservations/admin";
import { listVehicles } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { formatRange } from "@/lib/time";

export const metadata: Metadata = { title: "Rezerwacje · Fleet Guard" };

const Query = z.object({
  auto: z.guid().optional().catch(undefined),
  osoba: z.guid().optional().catch(undefined),
});

const ACTION_LABEL = { change: "Nadchodząca", amend: "Rozpoczęta", return: "Wydana", none: "" } as const;
const ACTION_TONE = { change: "ok", amend: "warn", return: "warn", none: "muted" } as const;

// Rezerwacje wszystkich osób dla admina (D-048): nadchodzące, rozpoczęte i wydane. Filtr auta (np. przed
// wyłączeniem auta do serwisu) albo osoby (np. po wyłączeniu konta).
export default async function AdminReservationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const query = Query.parse(await searchParams);
  const supabase = await createClient();
  const [rows, vehicles] = await Promise.all([
    listActiveReservations(supabase, { vehicleId: query.auto, userId: query.osoba }),
    listVehicles(supabase),
  ]);
  const now = new Date();
  const personName = query.osoba ? rows[0]?.person : undefined;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Rezerwacje</h1>
        <p className="mt-1 text-sm text-muted">
          Nadchodzące, rozpoczęte i wydane, wszystkich osób. Przeniesienie na inne auto albo anulowanie zawsze z powodem.
        </p>
      </div>

      <nav aria-label="Auto" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
        <ul className="flex w-max gap-2">
          {[{ id: undefined, name: "Wszystkie auta" }, ...vehicles].map((v) => {
            const active = v.id === query.auto;
            const href = v.id ? `/rezerwacje?auto=${v.id}` : "/rezerwacje";
            return (
              <li key={v.id ?? "all"}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap ${
                    active ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
                  }`}
                >
                  {v.name}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {query.osoba && (
        <p className="text-sm text-muted">
          Osoba: <span className="text-fg">{personName ?? "brak aktywnych rezerwacji"}</span> ·{" "}
          <Link href="/rezerwacje" className="text-accent underline-offset-2 hover:underline">
            pokaż wszystkie
          </Link>
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState icon={<CalendarIcon className="size-6" />} title="Brak aktywnych rezerwacji">
          {query.auto ? "To auto można wyłączyć z rezerwowania." : "Nadchodzące i trwające rezerwacje pojawią się tutaj."}
        </EmptyState>
      ) : (
        <ul className={`${cardClass} divide-y divide-line`}>
          {rows.map((r) => {
            const action = adminActionFor(r, now);
            return (
              <li key={r.id}>
                <Link href={`/rezerwacje/${r.id}`} className="flex items-center gap-3 p-3.5 hover:bg-raised">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{r.vehicle.name}</span>
                      <span className="font-mono text-xs text-faint">{r.vehicle.plate}</span>
                      {ACTION_LABEL[action] && <Badge tone={ACTION_TONE[action]}>{ACTION_LABEL[action]}</Badge>}
                    </span>
                    <span className="block text-sm text-muted">
                      <Nums>{formatRange(r.start, r.end, now)}</Nums> · {r.person}
                    </span>
                    <span className="block truncate text-xs text-faint">{r.purpose}</span>
                  </span>
                  <ChevronRightIcon className="size-5 shrink-0 text-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
