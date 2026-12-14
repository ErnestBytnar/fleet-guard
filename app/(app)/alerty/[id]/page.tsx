import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { BoltIcon, ChevronLeftIcon, FuelIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { ALERT_STATUS_LABELS, ALERT_STATUS_TONES, LOW_WEIGHT_RULES } from "@/lib/alerts/labels";
import { getAlert, getAlertHistory, getAlertSources } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { RULE_TITLES } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { CloseAlertForm } from "../forms";

export const metadata: Metadata = { title: "Alert · Fleet Guard" };

const Params = z.object({ id: z.guid() });
const Flash = z.object({ zamknieto: z.literal("1").optional().catch(undefined) });

const nf = (digits: number) => new Intl.NumberFormat("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const km = (v: number | null) => (v === null ? "—" : `${nf(0).format(v)} km`);
const liters = (v: number) => `${nf(2).format(v)} l`;
const pln = (v: number | null) => (v === null ? "—" : `${nf(2).format(v)} zł`);
const CHARGERS = { company: "firmowa", supercharger: "Supercharger", other: "inna" } as const;
const OPERATIONS: Record<string, string> = { INSERT: "Utworzenie", UPDATE: "Zmiana", DELETE: "Usunięcie" };
const shortId = (id: string) => id.slice(0, 8);

function Table({ caption, head, rows }: { caption: string; head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{caption}</h3>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-max text-left text-sm">
          <thead className="bg-raised text-xs text-muted">
            <tr>
              {head.map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular divide-y divide-line">
            {rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((c, j) => (
                  <td key={j} className="px-3 py-2 whitespace-nowrap">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Szczegóły alertu: wyjaśnienie, dane źródłowe wskazane w evidence, osoby powiązane, zamknięcie z komentarzem.
export default async function AlertPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") redirect("/");
  const parsed = Params.safeParse(await params);
  if (!parsed.success) notFound();
  const flash = Flash.parse(await searchParams);

  const supabase = await createClient();
  const alert = await getAlert(supabase, parsed.data.id);
  if (!alert) notFound();
  const [sources, history] = await Promise.all([
    getAlertSources(supabase, alert.evidence),
    viewer.role === "admin" ? getAlertHistory(supabase, alert.id) : Promise.resolve([]),
  ]);
  const linked = alert.people.some((p) => p.userId === viewer.id);
  const hasSources =
    sources.usages.length + sources.transactions.length + sources.readings.length + sources.drives.length + sources.charges.length > 0;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/alerty" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Alerty
      </Link>

      {flash.zamknieto && <Notice tone="success" title="Alert zamknięty." />}

      <section className={`${cardClass} flex flex-col gap-4 p-5`}>
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-muted">
            {alert.vehicle.kind === "ev" ? <BoltIcon /> : <FuelIcon />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-faint">{alert.ruleCode}</span>
              <Badge tone={ALERT_STATUS_TONES[alert.status]}>{ALERT_STATUS_LABELS[alert.status]}</Badge>
              {LOW_WEIGHT_RULES.has(alert.ruleCode) && <Badge tone="muted">słaby sygnał</Badge>}
            </div>
            <h1 className="text-lg font-semibold leading-tight">{RULE_TITLES[alert.ruleCode] ?? alert.ruleCode}</h1>
            <p className="text-sm text-muted">
              {alert.vehicle.name} <span className="font-mono text-xs text-faint">{alert.vehicle.plate}</span>
            </p>
          </div>
        </div>
        <dl className="tabular grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted">Okres od</dt>
            <dd>{formatDateTime(alert.start)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">do</dt>
            <dd>{formatDateTime(alert.end)}</dd>
          </div>
        </dl>
        <p className="text-sm leading-relaxed">{alert.explanation}</p>
        <p className="text-xs text-faint">Utworzono {formatDateTime(alert.createdAt)} przez reguły automatyczne.</p>
      </section>

      {hasSources && (
        <section className={`${cardClass} flex flex-col gap-4 p-5`}>
          <h2 className="text-base font-semibold">Dane źródłowe</h2>
          {sources.usages.length > 0 && (
            <Table
              caption="Wydanie i zwrot auta"
              head={["Wydanie", "Koniec rezerwacji", "Zwrot w systemie", "Zwrot wpisał(a)", "Powód zwrotu przez admina"]}
              rows={sources.usages.map((u) => [
                formatDateTime(u.checkedOutAt),
                formatDateTime(u.reservationEnd),
                u.checkedInAt ? formatDateTime(u.checkedInAt) : "bez zwrotu",
                u.returnedBy ?? "—",
                u.adminReason ?? "—",
              ])}
            />
          )}
          {sources.transactions.length > 0 && (
            <Table
              caption="Transakcje kartą paliwową"
              head={["Kiedy", "Karta", "Stacja", "Litry", "Kwota", "Podpis", "Rezerwacja", "ID"]}
              rows={sources.transactions.map((t) => [
                formatDateTime(t.occurred_at),
                `…${t.card_last4}`,
                t.station,
                liters(t.liters),
                pln(t.amount_pln),
                t.receipt_signature ?? "—",
                t.reservation_id ? "tak" : <span className="text-warn">brak</span>,
                <span key="id" className="font-mono text-xs text-faint" title={t.id}>{shortId(t.id)}</span>,
              ])}
            />
          )}
          {sources.readings.length > 0 && (
            <Table
              caption="Odczyty licznika"
              head={["Kiedy", "Licznik", "Źródło", "Wpisał(a)", "Stan", "ID"]}
              rows={sources.readings.map((r) => [
                formatDateTime(r.read_at),
                km(r.km),
                r.source === "manual" ? "wpis ręczny" : "API Tesli",
                r.recordedBy ?? "—",
                r.voided_at ? <span className="text-warn">unieważniony</span> : "ważny",
                <span key="id" className="font-mono text-xs text-faint" title={r.id}>{shortId(r.id)}</span>,
              ])}
            />
          )}
          {sources.drives.length > 0 && (
            <Table
              caption="Przejazdy Tesli (Tessie)"
              head={["Start", "Koniec", "Dystans", "Licznik przed", "Licznik po", "ID Tessie"]}
              rows={sources.drives.map((d) => [
                formatDateTime(d.started_at),
                formatDateTime(d.ended_at),
                km(d.distance_km),
                km(d.odometer_start_km),
                km(d.odometer_end_km),
                <span key="id" className="font-mono text-xs text-faint">{d.external_id}</span>,
              ])}
            />
          )}
          {sources.charges.length > 0 && (
            <Table
              caption="Ładowania Tesli (Tessie)"
              head={["Start", "Energia", "Koszt", "Ładowarka", "ID Tessie"]}
              rows={sources.charges.map((c) => [
                formatDateTime(c.started_at),
                `${nf(1).format(c.energy_kwh)} kWh`,
                pln(c.cost_pln),
                CHARGERS[c.charger_type],
                <span key="id" className="font-mono text-xs text-faint">{c.external_id}</span>,
              ])}
            />
          )}
        </section>
      )}

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <div>
          <h2 className="text-base font-semibold">Osoby powiązane</h2>
          <p className="text-xs text-muted">
            Osoby, których rezerwacje lub wpisy występują w danych alertu. Powiązanie nie oznacza sprawstwa. Osoba powiązana nie może zamknąć alertu.
          </p>
        </div>
        {alert.people.length === 0 ? (
          <p className="text-sm text-faint">Brak.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {alert.people.map((p) => (
              <li key={p.userId} className="flex flex-col py-2 text-sm">
                <span className="font-medium">{p.name ?? "Konto usunięte"}</span>
                <span className="text-xs text-muted">{p.basis}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {alert.status === "closed" ? (
        <section className={`${cardClass} flex flex-col gap-2 p-5`}>
          <h2 className="text-base font-semibold">Zamknięcie</h2>
          <p className="text-sm text-muted">
            {alert.closedAt ? formatDateTime(alert.closedAt) : ""}
            {alert.closedBy ? ` · ${alert.closedBy}` : ""}
          </p>
          <p className="text-sm leading-relaxed whitespace-pre-line">{alert.closeComment}</p>
        </section>
      ) : viewer.role === "admin" ? (
        <section className={`${cardClass} flex flex-col gap-3 p-5`}>
          <h2 className="text-base font-semibold">Zamknij alert</h2>
          {linked ? (
            <Notice tone="info" title="Ten alert dotyczy Ciebie.">
              Zamknąć go musi inny administrator.
            </Notice>
          ) : (
            <CloseAlertForm alertId={alert.id} />
          )}
        </section>
      ) : (
        <p className="text-sm text-muted">Alert jest otwarty. Zamyka go administrator floty z komentarzem.</p>
      )}

      {history.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted">Historia (dziennik zmian)</h2>
          <ul className="flex flex-col gap-1 text-xs text-muted">
            {history.map((h, i) => (
              <li key={i} className="tabular">
                {formatDateTime(h.at)} · {OPERATIONS[h.operation] ?? h.operation} · {h.actor ?? (h.actorRole === "service_role" ? "reguły automatyczne" : h.actorRole)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
