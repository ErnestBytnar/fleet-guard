import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { BoltIcon, ChevronLeftIcon, ChevronRightIcon, FuelIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { buttonClass, cardClass } from "@/components/ui/styles";
import { ALERT_STATUS_LABELS, ALERT_STATUS_TONES, LOW_WEIGHT_RULES } from "@/lib/alerts/labels";
import { listAlertExplanations, seenThrough } from "@/lib/alerts/explanations";
import { casesOfAlert, listOpenCases } from "@/lib/cases/queries";
import { getAlert, getAlertHistory, getAlertSources } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { formatParam } from "@/lib/rules/params";
import { timelineHref } from "@/lib/timeline/build";
import { RULE_TITLES, ruleByCode } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { AlertToCaseForm, NewCaseForm } from "../../sprawy/forms";
import { CloseAlertForm, MarkExplanationsSeenForm } from "../forms";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Alert · Fleet Guard" };

const Params = z.object({ id: z.guid() });
const Flash = z.object({
  zamknieto: z.literal("1").optional().catch(undefined),
  przeczytano: z.literal("1").optional().catch(undefined),
  sprawa: z.literal("1").optional().catch(undefined),
});

const nf = (digits: number) => new Intl.NumberFormat("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const km = (v: number | null) => (v === null ? "—" : `${nf(0).format(v)} km`);
const liters = (v: number) => `${nf(2).format(v)} l`;
const pln = (v: number | null) => (v === null ? "—" : `${nf(2).format(v)} zł`);
const CHARGERS = { company: "firmowa", supercharger: "Supercharger", other: "inna" } as const;
const OPERATIONS: Record<string, string> = { INSERT: "Utworzenie", UPDATE: "Zmiana", DELETE: "Usunięcie" };
// Skrót UUID: ostatnie 8 znaków (losowe w v4, a w danych z seeda tylko końcówka odróżnia rekordy); pełny w title.
const shortId = (id: string) => `…${id.slice(-8)}`;

// Komórka danych: tekst z liczbami przez Nums (liczby mono, słowa zwykłym krojem); gotowe elementy bez zmian.
const cell = (c: React.ReactNode) => (typeof c === "string" ? <Nums>{c}</Nums> : c);

// Dane źródłowe: na telefonie każdy wiersz to karta (pierwsza kolumna jako nagłówek, reszta jako pary etykieta i
// wartość w dwóch kolumnach), bo tabela z 6–8 kolumnami ucina się na wąskim ekranie. Od md zwykła tabela. Te same dane w obu widokach.
function Table({ caption, head, rows }: { caption: string; head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{caption}</h3>
      <ul className="flex flex-col divide-y divide-line rounded-xl border border-line md:hidden">
        {rows.map((cells, i) => {
          // Ostatnia kolumna „ID…” idzie do nagłówka karty, po prawej: krótka i rzadko czytana.
          const idLast = head[head.length - 1]?.startsWith("ID") ?? false;
          const middle = idLast ? cells.slice(1, -1) : cells.slice(1);
          return (
            <li key={i} className="flex flex-col gap-1.5 px-3.5 py-3 text-sm">
              <p className="flex items-baseline justify-between gap-3 font-medium">
                <span>{cell(cells[0])}</span>
                {idLast && cells[cells.length - 1]}
              </p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                {middle.map((c, j) => (
                  <div key={j} className="min-w-0">
                    <dt className="text-xs text-faint">{head[j + 1]}</dt>
                    <dd className="[overflow-wrap:anywhere]">{cell(c)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
      <div className="hidden overflow-x-auto rounded-xl border border-line md:block">
        <table className="w-full min-w-max text-left text-[13px]">
          <thead className="bg-raised text-xs text-muted">
            <tr>
              {head.map((h) => (
                <th key={h} scope="col" className="px-2 py-2 font-medium whitespace-nowrap first:pl-3 last:pr-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((c, j) => (
                  <td key={j} className="px-2 py-2 whitespace-nowrap first:pl-3 last:pr-3">
                    {cell(c)}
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

const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

// UUID w treści skrócony jak kolumna ID w tabelach, pełny w podpowiedzi.
function withShortIds(text: string): React.ReactNode[] {
  return text.split(UUID).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} title={part} className="font-mono text-xs text-faint">
        {shortId(part)}
      </span>
    ) : (
      part
    ),
  );
}

// Wyjaśnienie alertu. Tekst w bazie się nie zmienia; tu tylko wyświetlanie: końcowe „Dane: …” (lista identyfikatorów)
// i pełne UUID przenosimy do rozwijanej części, gdzie jest cały tekst bez skrótów. Dane źródłowe zostają w zasięgu
// jednego dotknięcia, a treść da się przeczytać na telefonie.
function Explanation({ text }: { text: string }) {
  const ids = new Set(text.match(new RegExp(UUID.source, "gi")) ?? []);
  const cut = text.lastIndexOf(" Dane: ");
  const main = cut > 0 ? text.slice(0, cut) : text;
  return (
    <>
      {/* Długie zdanie: zwykły krój z równymi cyframi; mono w zdaniu rozrywa „214,0” na „214 , 0”. */}
      <p className="text-sm leading-relaxed tabular-nums">{withShortIds(main)}</p>
      {ids.size > 0 && (
        <details className="group rounded-xl border border-line text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
            <span>Identyfikatory rekordów ({ids.size})</span>
            <ChevronRightIcon className="size-4 transition-transform group-open:rotate-90" />
          </summary>
          <div className="border-t border-line px-3.5 py-3">
            <p className="text-xs text-faint">Pełny tekst alertu:</p>
            <p className="mt-1.5 font-mono text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">{text}</p>
          </div>
        </details>
      )}
    </>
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
  // Wyjaśnienia osób powiązanych tylko dla admina (D-054; księgowość i tak dostałaby pustą listę z RLS).
  // Sprawy (D-055) tylko dla admina.
  const isAdmin = viewer.role === "admin";
  const [sources, history, explanations, alertCases, openCases] = await Promise.all([
    getAlertSources(supabase, alert.evidence),
    isAdmin ? getAlertHistory(supabase, alert.id) : Promise.resolve([]),
    isAdmin ? listAlertExplanations(supabase, alert.id) : Promise.resolve([]),
    isAdmin ? casesOfAlert(supabase, alert.id) : Promise.resolve([]),
    isAdmin ? listOpenCases(supabase) : Promise.resolve([]),
  ]);
  const openCase = alertCases.find((c) => c.status === "open");
  const unseen = explanations.filter((e) => !e.seen).length;
  const linked = alert.people.some((p) => p.userId === viewer.id);
  const hasSources =
    sources.usages.length + sources.transactions.length + sources.readings.length + sources.drives.length + sources.charges.length > 0;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/alerty" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Alerty
      </Link>

      {flash.zamknieto && <Notice tone="success" title="Alert zamknięty." />}
      {flash.przeczytano && <Notice tone="success" title="Wyjaśnienia oznaczone jako przeczytane." />}
      {flash.sprawa && <Notice tone="success" title="Alert dodany do sprawy." />}

      <section className={`${cardClass} flex flex-col gap-4 p-5`}>
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-muted">
            {alert.vehicle.kind === "ev" ? <BoltIcon /> : <FuelIcon />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-faint">
                {alert.ruleCode} · wersja {alert.ruleVersion}
              </span>
              <Badge tone={ALERT_STATUS_TONES[alert.status]}>{ALERT_STATUS_LABELS[alert.status]}</Badge>
              {LOW_WEIGHT_RULES.has(alert.ruleCode) && <Badge tone="muted">słaby sygnał</Badge>}
            </div>
            <h1 className="text-lg font-semibold leading-tight">{RULE_TITLES[alert.ruleCode] ?? alert.ruleCode}</h1>
            <p className="text-sm text-muted">
              {alert.vehicle.name} <span className="font-mono text-xs text-faint">{alert.vehicle.plate}</span>
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted">Okres od</dt>
            <dd>
            <Nums>{formatDateTime(alert.start)}</Nums>
          </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">do</dt>
            <dd>
            <Nums>{formatDateTime(alert.end)}</Nums>
          </dd>
          </div>
        </dl>
        <Explanation text={alert.explanation} />
        <RuleThresholds code={alert.ruleCode} version={alert.ruleVersion} params={alert.ruleParams} />
        <Link href={timelineHref(alert.vehicle.id, alert.start, alert.end)} className={buttonClass({ variant: "secondary" })}>
          Oś czasu auta w okresie alertu
        </Link>
        <p className="text-xs text-faint">Utworzono <Nums>{formatDateTime(alert.createdAt)}</Nums> przez reguły automatyczne.</p>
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
                <span key="card" className="tabular">…{t.card_last4}</span>,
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

      {viewer.role === "admin" && alert.people.length > 0 && (
        <section className={`${cardClass} flex flex-col gap-3 p-5`} aria-labelledby="explanations-heading">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="explanations-heading" className="text-base font-semibold">
              Wyjaśnienia osób powiązanych
            </h2>
            {unseen > 0 && <Badge tone="warn">{`nieprzeczytane: ${unseen}`}</Badge>}
          </div>
          {explanations.length === 0 ? (
            <p className="text-sm text-faint">
              Brak. Osoba powiązana może dodać wyjaśnienie w zakładce „Wyjaśnienia”, dopóki alert jest otwarty.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {explanations.map((e) => (
                <li key={e.id} className={`rounded-lg border p-3 ${e.seen ? "border-line" : "border-warn"}`}>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="font-medium text-fg">{e.author}</span>
                    <Nums>{formatDateTime(e.updatedAt)}</Nums>
                    {e.updatedAt.getTime() - e.createdAt.getTime() > 1000 && <span>(poprawione)</span>}
                    {!e.seen && <Badge tone="warn">nowe</Badge>}
                  </p>
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed">{e.body}</p>
                </li>
              ))}
            </ul>
          )}
          {unseen > 0 && alert.status === "open" && <MarkExplanationsSeenForm alertId={alert.id} seenThrough={seenThrough(explanations)} />}
        </section>
      )}

      {isAdmin && (
        <section className={`${cardClass} flex flex-col gap-3 p-5`}>
          <h2 className="text-base font-semibold">Sprawa</h2>
          {alertCases.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm">
              {alertCases.map((c) => (
                <li key={c.id}>
                  <Link href={`/sprawy/${c.id}`} className="text-accent hover:underline">
                    {c.title}
                  </Link>{" "}
                  <span className="text-xs text-muted">({c.status === "open" ? "otwarta" : "zamknięta"})</span>
                </li>
              ))}
            </ul>
          )}
          {!openCase && (
            <>
              {openCases.length > 0 && <AlertToCaseForm alertId={alert.id} cases={openCases} />}
              <details className="text-sm">
                <summary className="min-h-11 cursor-pointer py-2 text-muted">Nowa sprawa z tym alertem</summary>
                <NewCaseForm alertId={alert.id} />
              </details>
            </>
          )}
        </section>
      )}

      {alert.status === "closed" ? (
        <section className={`${cardClass} flex flex-col gap-2 p-5`}>
          <h2 className="text-base font-semibold">Zamknięcie</h2>
          <p className="text-sm text-muted">
            {alert.closedAt && <Nums>{formatDateTime(alert.closedAt)}</Nums>}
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
            <CloseAlertForm alertId={alert.id} unseenExplanations={unseen} seenThrough={seenThrough(explanations)} />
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
              <li key={i}>
                <Nums>{formatDateTime(h.at)}</Nums> · {OPERATIONS[h.operation] ?? h.operation} · {h.actor ?? (h.actorRole === "service_role" ? "reguły automatyczne" : h.actorRole)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// Progi, z którymi alert powstał (D-051): kopia z wersji reguły w chwili zapisu, nie bieżące progi.
function RuleThresholds({ code, version, params }: { code: string; version: number; params: Record<string, number> }) {
  const specs = ruleByCode(code)?.params ?? [];
  const entries = Object.entries(params);
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-raised p-3 text-sm">
      <p className="text-xs text-muted">
        Reguła {code} w wersji <Nums>{String(version)}</Nums>
        {entries.length === 0 ? ": bez progów liczbowych." : ", progi w chwili utworzenia alertu:"}
      </p>
      {entries.length > 0 && (
        <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {entries.map(([key, value]) => {
            const spec = specs.find((s) => s.key === key);
            return (
              <div key={key} className="flex justify-between gap-3">
                <dt className="text-muted">{spec?.label ?? key}</dt>
                <dd>
                  <Nums>{spec ? formatParam(spec, value) : String(value)}</Nums>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}
