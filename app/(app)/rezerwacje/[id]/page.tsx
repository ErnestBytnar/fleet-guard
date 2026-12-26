import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { adminActionFor, getReservationForAdmin } from "@/lib/reservations/admin";
import { conflicts } from "@/lib/reservations/availability";
import { getBusyPeriods, listVehicles } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatRange, warsawWallTime } from "@/lib/time";
import { AmendStartedForm, CancelUpcomingForm, ChangeForm } from "./forms";

export const metadata: Metadata = { title: "Rezerwacja · Fleet Guard" };

const Params = z.object({ id: z.guid() });
const Flash = z.object({
  zmieniono: z.literal("1").optional().catch(undefined),
  anulowano: z.literal("1").optional().catch(undefined),
  zakonczono: z.literal("1").optional().catch(undefined),
});

// Rezerwacja dowolnej osoby dla admina (D-048): przyszła — przeniesienie na inne auto lub termin albo anulowanie;
// rozpoczęta i nieodebrana — anulowanie albo zakończenie teraz; wydana — zwrot w „Auta wydane”. Zawsze z powodem.
export default async function AdminReservationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const parsed = Params.safeParse(await params);
  if (!parsed.success) notFound();
  const flash = Flash.parse(await searchParams);

  const supabase = await createClient();
  const r = await getReservationForAdmin(supabase, parsed.data.id);
  if (!r) notFound();
  const now = new Date();
  const action = adminActionFor(r, now);

  let vehicles: { id: string; label: string; busy: boolean }[] = [];
  if (action === "change") {
    const [all, busy] = await Promise.all([listVehicles(supabase), getBusyPeriods(supabase, r.start, r.end)]);
    vehicles = all.map((v) => ({
      id: v.id,
      label: `${v.name} (${v.plate})`,
      busy: v.id !== r.vehicle.id && conflicts(busy, v.id, r.start, r.end).length > 0,
    }));
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/rezerwacje" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Rezerwacje
      </Link>
      {flash.zmieniono && <Notice tone="success" title="Rezerwacja zmieniona." />}
      {flash.anulowano && <Notice tone="success" title="Rezerwacja anulowana." />}
      {flash.zakonczono && <Notice tone="success" title="Rezerwacja zakończona." />}

      <section className={`${cardClass} flex flex-col gap-4 p-5`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{r.vehicle.name}</h1>
            <p className="font-mono text-xs text-faint">{r.vehicle.plate}</p>
          </div>
          <Badge tone={r.status === "cancelled" ? "muted" : r.status === "in_use" ? "warn" : "ok"}>
            {r.status === "cancelled" ? "Anulowana" : r.status === "in_use" ? "Wydana" : r.status === "returned" ? "Zwrócona" : r.releasedAt ? "Zwolniona" : "Zarezerwowana"}
          </Badge>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-sm">
          <dt className="text-muted">Osoba</dt>
          <dd className="break-words">{r.person}</dd>
          <dt className="text-muted">Termin</dt>
          <dd>
            <Nums>{formatRange(r.start, r.end, now)}</Nums>
          </dd>
          <dt className="text-muted">Cel</dt>
          <dd className="break-words">{r.purpose}</dd>
          {r.correction && (
            <>
              <dt className="text-muted">Zmiana admina</dt>
              <dd className="break-words">
                {r.correction.reason} · <Nums>{formatDateTime(r.correction.at)}</Nums>
              </dd>
            </>
          )}
        </dl>
      </section>

      {action === "change" && (
        <>
          <section className={`${cardClass} p-5`}>
            <h2 className="mb-1 font-semibold">Przenieś na inne auto lub termin</h2>
            <p className="mb-4 text-sm text-muted">Np. gdy auto idzie do serwisu albo trzeba je wyłączyć.</p>
            <ChangeForm
              reservationId={r.id}
              vehicles={vehicles}
              currentVehicleId={r.vehicle.id}
              start={warsawWallTime(r.start)}
              end={warsawWallTime(r.end)}
            />
          </section>
          <section className={`${cardClass} p-5`}>
            <h2 className="mb-4 font-semibold">Anuluj</h2>
            <CancelUpcomingForm reservationId={r.id} />
          </section>
        </>
      )}
      {action === "amend" && (
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-1 font-semibold">Rezerwacja już się rozpoczęła</h2>
          <p className="mb-4 text-sm text-muted">
            Od 30 minut przed początkiem rezerwację można tylko anulować albo skrócić (minione godziny zostają w danych reguł).
            Żeby dać tej osobie inne auto, anuluj i zarezerwuj nowe od teraz.
          </p>
          <AmendStartedForm reservationId={r.id} canEndNow={now > r.start} />
        </section>
      )}
      {action === "return" && (
        <Notice tone="info" title="Auto jest wydane.">
          Zwrot za tę osobę wpiszesz w{" "}
          <Link href="/zwroty" className="text-accent underline-offset-2 hover:underline">
            „Auta wydane”
          </Link>
          .
        </Notice>
      )}
    </div>
  );
}
