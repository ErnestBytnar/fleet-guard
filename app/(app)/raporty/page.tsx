import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { EmptyState } from "@/components/ui/empty-state";
import { DownloadIcon, ReportIcon, UploadIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { listAlerts } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { listImports, listTransactions, type TransactionRow } from "@/lib/fuel/queries";
import {
  CLOSING_DAYS,
  COST_VIEW_LABELS,
  COST_VIEWS,
  costPeriod,
  costView,
  loadCostData,
  monthPeriod,
  roundMoney,
  type CostCell,
  type CostData,
  type CostPeriod,
  type CostView,
  type CostViewKind,
} from "@/lib/reports/costs";
import { EXPORT_KINDS } from "@/lib/reports/exports";
import { createClient } from "@/lib/supabase/server";
import { LOW_UTILIZATION_PCT, loadUtilization, UTILIZATION_HINT } from "@/lib/reports/utilization";
import { addMonths, formatDateTime, isLocalMonth, warsawMonth } from "@/lib/time";

export const metadata: Metadata = { title: "Raporty · Fleet Guard" };

const MONTHS = 12;
const TABS = ["zamkniecie", "transakcje", "koszty", "wykorzystanie"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = { zamkniecie: "Zamknięcie okresu", transakcje: "Transakcje", koszty: "Koszty", wykorzystanie: "Wykorzystanie" };

const Query = z.object({
  // Stary parametr (linki sprzed F-7): miesiąc zamieniamy na od–do.
  miesiac: z.string().refine(isLocalMonth).optional().catch(undefined),
  od: z.string().optional().catch(undefined),
  do: z.string().optional().catch(undefined),
  widok: z.enum(COST_VIEWS).optional().catch(undefined),
  zakladka: z.enum(TABS).optional().catch(undefined),
});

const MONTH_NAMES = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const nf = (digits: number) => new Intl.NumberFormat("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const EXPORT_LABELS: Record<(typeof EXPORT_KINDS)[number], string> = { transakcje: "Transakcje", rezerwacje: "Rezerwacje", alerty: "Alerty" };

type Params = { od: string; do: string; zakladka?: Tab; widok?: CostViewKind };
function href(p: Params): string {
  const q = new URLSearchParams({ od: p.od, do: p.do });
  if (p.zakladka && p.zakladka !== "zamkniecie") q.set("zakladka", p.zakladka);
  if (p.widok && p.widok !== "osoba-auto") q.set("widok", p.widok);
  return `/raporty?${q.toString()}`;
}

// Raporty dla księgowości i admina (F-7): jeden okres od–do na całą stronę (miesiąc to skrót), zakładki
// „Zamknięcie okresu” (podsumowanie i paczka CSV), „Transakcje”, „Koszty”. Domyślnie 1.–10. dnia poprzedni miesiąc.
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") redirect("/");
  const query = Query.parse(await searchParams);
  const now = new Date();

  const legacy = query.miesiac && query.od === undefined && query.do === undefined ? monthPeriod(query.miesiac, now) : null;
  const period = costPeriod(legacy?.from ?? query.od, legacy?.to ?? query.do, now);
  const tab: Tab = query.zakladka ?? "zamkniecie";
  const kind: CostViewKind = query.widok ?? "osoba-auto";
  const current = warsawMonth(now);
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(current, -i));

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Raporty</h1>
          <p className="mt-1 text-sm text-muted">Zamknięcie miesiąca, transakcje kartami, koszty przejazdów i eksport CSV.</p>
        </div>
        {viewer.role === "admin" && (
          <Link href="/import" className={buttonClass({ variant: "secondary" })}>
            <UploadIcon className="size-4" /> Import transakcji
          </Link>
        )}
      </div>

      <nav aria-label="Miesiąc" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
        <ul className="flex w-max gap-2">
          {months.map((m) => {
            const mp = monthPeriod(m, now);
            const active = !("error" in period) && period.from === mp.from && period.to === mp.to;
            return (
              <li key={m}>
                <Link
                  href={href({ od: mp.from, do: mp.to, zakladka: tab, widok: kind })}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
                    active ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
                  }`}
                >
                  <Nums>{monthLabel(m)}</Nums>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <form method="get" action="/raporty" className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        {tab !== "zamkniecie" && <input type="hidden" name="zakladka" value={tab} />}
        {kind !== "osoba-auto" && <input type="hidden" name="widok" value={kind} />}
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Od
          <input type="date" name="od" defaultValue={"error" in period ? "" : period.from} required className={`${inputClass} tabular`} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Do
          <input type="date" name="do" defaultValue={"error" in period ? "" : period.to} required className={`${inputClass} tabular`} />
        </label>
        <button type="submit" className={`${buttonClass({ variant: "secondary" })} col-span-2 sm:col-span-1`}>
          Pokaż okres
        </button>
      </form>

      {"error" in period ? (
        <Notice tone="warning" title={period.error} />
      ) : (
        <>
          <nav aria-label="Raport" className="-mx-4 flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none]">
            {TABS.map((t) => (
              <Link
                key={t}
                href={href({ od: period.from, do: period.to, zakladka: t, widok: kind })}
                aria-current={t === tab ? "page" : undefined}
                className={`-mb-px flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap ${
                  t === tab ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
                }`}
              >
                {TAB_LABELS[t]}
              </Link>
            ))}
          </nav>
          {tab === "zamkniecie" && <ClosingTab period={period} now={now} />}
          {tab === "transakcje" && <TransactionsTab period={period} />}
          {tab === "koszty" && <CostsTab period={period} kind={kind} />}
          {tab === "wykorzystanie" && <UtilizationTab period={period} />}
        </>
      )}
    </div>
  );
}

const periodText = (p: CostPeriod) => `${p.from} – ${p.to}`;

function ExportLinks({ period }: { period: CostPeriod }) {
  const q = `od=${period.from}&do=${period.to}`;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted">
        Eksport: <Nums>{periodText(period)}</Nums>
      </h2>
      <a href={`/raporty/eksport?rodzaj=paczka&${q}`} className={buttonClass()} download>
        <DownloadIcon className="size-4" /> Pobierz wszystko (ZIP)
      </a>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {EXPORT_KINDS.map((kind) => (
          <a key={kind} href={`/raporty/eksport?rodzaj=${kind}&${q}`} className={buttonClass({ variant: "secondary" })} download>
            <DownloadIcon className="size-4" /> {EXPORT_LABELS[kind]}
          </a>
        ))}
      </div>
      <p className="text-xs text-faint">
        Paczka: transakcje, rezerwacje, alerty, cztery widoki kosztów i wykorzystanie floty. UTF-8 ze znacznikiem BOM, średnik, przecinek dziesiętny: otwiera się
        poprawnie w polskim Excelu.
      </p>
    </section>
  );
}

// Zamknięcie okresu (ulepszenie 2): wszystko, co księgowość sprawdza przed rozliczeniem, na jednym ekranie.
async function ClosingTab({ period, now }: { period: CostPeriod; now: Date }) {
  const supabase = await createClient();
  const [transactions, openAlerts, costs] = await Promise.all([
    listTransactions(supabase, period.start, period.end),
    listAlerts(supabase, { status: "open", from: period.start, to: period.end, limit: 500 }),
    loadCostData(supabase, period.start, period.end),
  ]);
  const uncovered = transactions.filter((t) => !t.reservationId);
  const totalAmount = roundMoney(transactions.reduce((s, t) => s + t.amountPln, 0));
  const estimate = roundMoney(costs.usages.reduce((s, u) => s + (u.cost ?? 0), 0));
  const card = roundMoney([...costs.cardPlnByVehicle.values()].reduce((s, v) => s + v, 0));
  const notes = costView("auto", costs).notes;
  const stillOpen = period.end > now;

  return (
    <div className="flex flex-col gap-5">
      {stillOpen && (
        <Notice tone="info" title="Okres jeszcze trwa.">
          Do {CLOSING_DAYS}. dnia miesiąca strona domyślnie pokazuje poprzedni pełny miesiąc.
        </Notice>
      )}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          { label: "Transakcje kartami", value: `${transactions.length} · ${nf(2).format(totalAmount)} zł` },
          { label: "Tankowania bez rezerwacji", value: String(uncovered.length), warn: uncovered.length > 0 },
          { label: "Otwarte alerty z okresu", value: openAlerts.length > 500 ? "ponad 500" : String(openAlerts.length), warn: openAlerts.length > 0 },
          { label: "Szacowany koszt przejazdów", value: `${nf(2).format(estimate)} zł` },
          { label: "Karta − szacunek", value: `${nf(2).format(roundMoney(card - estimate))} zł` },
          { label: "Użycia aut", value: String(costs.usages.length) },
        ].map((s) => (
          <div key={s.label} className={`${cardClass} p-4`}>
            <dt className="text-xs text-muted">{s.label}</dt>
            <dd className={`tabular mt-1 text-lg font-semibold ${s.warn ? "text-warn" : ""}`}>{s.value}</dd>
          </div>
        ))}
      </dl>
      {notes.map((note) => (
        <p key={note} className="-mt-3 text-xs text-faint">
          {note}
        </p>
      ))}

      {uncovered.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted">Tankowania bez rezerwacji</h2>
          <TransactionList rows={uncovered.slice(0, 20)} />
          {uncovered.length > 20 && <p className="text-xs text-muted">Pierwsze 20 z {uncovered.length}: pełna lista w zakładce „Transakcje” i w CSV.</p>}
        </section>
      )}
      {openAlerts.length > 0 && (
        <p className="text-sm">
          <Link href="/alerty" className="text-accent underline-offset-2 hover:underline">
            Otwarte alerty do przejrzenia
          </Link>{" "}
          <span className="text-muted">(alert dotyczy auta i okresu; zamyka go administrator z komentarzem)</span>
        </p>
      )}
      <ExportLinks period={period} />
    </div>
  );
}

function TransactionList({ rows }: { rows: TransactionRow[] }) {
  return (
    <>
      <ul className={`${cardClass} divide-y divide-line md:hidden`}>
        {rows.map((t) => (
          <li key={t.id} className="flex flex-col gap-0.5 px-4 py-3 text-sm">
            <span className="flex justify-between gap-3">
              <span className="font-medium">
                <Nums>{formatDateTime(t.occurredAt)}</Nums>
              </span>
              <span className="tabular">{nf(2).format(t.amountPln)} zł</span>
            </span>
            <span className="text-muted">
              {t.vehicle.name} · {t.station} · <span className="tabular">{nf(2).format(t.liters)} l</span>
            </span>
            <span className="text-xs">{t.reservationId ? <span className="text-muted">{t.person ?? "rezerwacja"}</span> : <span className="text-warn">bez rezerwacji</span>}</span>
          </li>
        ))}
      </ul>
      <div className={`${cardClass} hidden overflow-x-auto md:block`}>
        <table className="w-full text-left text-sm">
          <thead className="bg-raised text-xs text-muted">
            <tr>
              {["Kiedy", "Auto", "Karta", "Stacja", "Litry", "Kwota", "Rezerwacja"].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((t) => (
              <tr key={t.id}>
                <td className="px-3 py-2 whitespace-nowrap">
                  <Nums>{formatDateTime(t.occurredAt)}</Nums>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {t.vehicle.name} <span className="font-mono text-xs text-faint">{t.vehicle.plate}</span>
                </td>
                <td className="tabular px-3 py-2">…{t.cardLast4}</td>
                <td className="px-3 py-2">{t.station}</td>
                <td className="tabular px-3 py-2 text-right">{nf(2).format(t.liters)}</td>
                <td className="tabular px-3 py-2 text-right whitespace-nowrap">{nf(2).format(t.amountPln)} zł</td>
                <td className="px-3 py-2 whitespace-nowrap">{t.reservationId ? (t.person ?? "tak") : <span className="text-warn">brak</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function TransactionsTab({ period }: { period: CostPeriod }) {
  const supabase = await createClient();
  const [transactions, imports] = await Promise.all([listTransactions(supabase, period.start, period.end), listImports(supabase, 3)]);
  const totalLiters = transactions.reduce((s, t) => s + t.liters, 0);
  const totalAmount = transactions.reduce((s, t) => s + t.amountPln, 0);
  const uncovered = transactions.filter((t) => !t.reservationId).length;

  return (
    <div className="flex flex-col gap-5">
      {/* Pusty okres: jeden komunikat zamiast czterech kafelków z zerami. */}
      {transactions.length === 0 ? (
        <EmptyState icon={<ReportIcon className="size-6" />} title={`Brak transakcji: ${periodText(period)}`}>
          Transakcje kartami paliwowymi pojawiają się po imporcie pliku CSV od operatora kart.
        </EmptyState>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Transakcje", value: String(transactions.length) },
              { label: "Litry", value: nf(2).format(totalLiters) },
              { label: "Kwota", value: `${nf(2).format(totalAmount)} zł` },
              { label: "Bez rezerwacji", value: String(uncovered), warn: uncovered > 0 },
            ].map((s) => (
              <div key={s.label} className={`${cardClass} p-4`}>
                <dt className="text-xs text-muted">{s.label}</dt>
                <dd className={`tabular mt-1 text-xl font-semibold ${s.warn ? "text-warn" : ""}`}>{s.value}</dd>
              </div>
            ))}
          </dl>
          <TransactionList rows={transactions} />
        </>
      )}
      <a href={`/raporty/eksport?rodzaj=transakcje&od=${period.from}&do=${period.to}`} className={buttonClass({ variant: "secondary" })} download>
        <DownloadIcon className="size-4" /> CSV: transakcje
      </a>
      {imports.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted">Ostatnie importy</h2>
          <ul className="flex flex-col gap-1 text-xs text-muted">
            {imports.map((i) => (
              <li key={i.id}>
                <Nums>{formatDateTime(i.importedAt)}</Nums> · {i.fileName} · <span className="tabular">{i.inserted}</span> nowych,{" "}
                <span className="tabular">{i.duplicate}</span> już było, <span className="tabular">{i.rejected}</span> odrzuconych
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// Raporty kosztów (D-044, D-045): rodzaj raportu dla okresu z góry strony, tabela z wierszem SUMA (na telefonie
// karty, ulepszenie 11) i eksport CSV tego samego widoku.
function cellText(cell: CostCell): string {
  if (cell.kind === "text") return cell.value ?? "";
  if (cell.kind === "date") return formatDateTime(cell.value);
  if (cell.value == null) return "—";
  return `${nf(cell.decimals).format(cell.value)}${cell.unit ? ` ${cell.unit}` : ""}`;
}

async function CostsTab({ period, kind }: { period: CostPeriod; kind: CostViewKind }) {
  const supabase = await createClient();
  const data: CostData = await loadCostData(supabase, period.start, period.end);
  const view: CostView = costView(kind, data);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="costs-title">
      <div>
        <h2 id="costs-title" className="sr-only">
          Koszty przejazdów
        </h2>
        <p className="text-xs text-faint">
          Szacunek: km × spalanie auta na 100 km × cena z dnia wydania auta. Rozliczenie kosztów, nie ocena jazdy.
        </p>
      </div>
      <nav aria-label="Rodzaj raportu kosztów" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
        <ul className="flex w-max gap-2">
          {COST_VIEWS.map((v) => (
            <li key={v}>
              <Link
                href={href({ od: period.from, do: period.to, zakladka: "koszty", widok: v })}
                aria-current={v === kind ? "page" : undefined}
                className={`flex min-h-11 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap ${
                  v === kind ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
                }`}
              >
                {COST_VIEW_LABELS[v]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {view.rows.length === 0 ? (
        <p className="text-sm text-muted">Brak danych w tym okresie.</p>
      ) : (
        <>
          <ul className={`${cardClass} divide-y divide-line md:hidden`}>
            {view.rows.map((row, r) => (
              <li key={r} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <span className="font-medium">{cellText(row[0]!)}</span>
                <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-xs">
                  {row.slice(1).map((cell, i) =>
                    cell.kind === "text" && !cell.value ? null : (
                      <div key={i} className="contents">
                        <dt className="text-muted">{view.header[i + 1]}</dt>
                        <dd className={view.numeric[i + 1] ? "tabular text-right" : "text-right"}>{cellText(cell)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </li>
            ))}
            <li className="flex flex-col gap-1 bg-raised px-4 py-3 text-sm font-semibold">
              <span>SUMA</span>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-xs">
                {view.total.slice(1).map((cell, i) =>
                  cell.kind !== "num" || cell.value == null ? null : (
                    <div key={i} className="contents">
                      <dt className="font-normal text-muted">{view.header[i + 1]}</dt>
                      <dd className="tabular text-right">{cellText(cell)}</dd>
                    </div>
                  ),
                )}
              </dl>
            </li>
          </ul>
          <div className={`${cardClass} hidden overflow-x-auto md:block`}>
            <table className="w-full text-left text-sm">
              <thead className="bg-raised text-xs text-muted">
                <tr>
                  {view.header.map((h, i) => (
                    <th key={h} scope="col" className={`px-3 py-2 font-medium ${view.numeric[i] ? "text-right" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {view.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, i) => (
                      <td key={i} className={`px-3 py-2 whitespace-nowrap ${view.numeric[i] ? "tabular text-right" : ""}`}>
                        {cellText(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-raised font-semibold">
                <tr>
                  {view.total.map((cell, i) => (
                    <td key={i} className={`px-3 py-2 whitespace-nowrap ${view.numeric[i] ? "tabular text-right" : ""}`}>
                      {cell.kind === "num" && cell.value == null ? "" : cellText(cell)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {view.notes.map((note) => (
            <p key={note} className="text-xs text-faint">
              {note}
            </p>
          ))}
          <a href={`/raporty/eksport?rodzaj=koszty&widok=${kind}&od=${period.from}&do=${period.to}`} className={buttonClass({ variant: "secondary" })} download>
            <DownloadIcon className="size-4" /> CSV: {COST_VIEW_LABELS[kind]}
          </a>
        </>
      )}
    </section>
  );
}

// Wykorzystanie floty (D-057): dni robocze z rezerwacją (pon.–pt. bez świąt ustawowych), km i koszt z raportu kosztów.
async function UtilizationTab({ period }: { period: CostPeriod }) {
  const supabase = await createClient();
  const costs = await loadCostData(supabase, period.start, period.end);
  const { rows, days } = await loadUtilization(supabase, period, costs);
  const money = (v: number | null) => (v === null ? "—" : `${nf(2).format(v)} zł`);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="utilization-title">
      <div>
        <h2 id="utilization-title" className="text-sm font-medium text-muted">
          Wykorzystanie aut: <Nums>{`${days} dni roboczych w okresie`}</Nums>
        </h2>
        <p className="text-xs text-faint">
          Dzień roboczy (pon.–pt. bez świąt ustawowych) liczy się, gdy auto ma tego dnia nieanulowaną rezerwację. Koszt to szacunek z raportu
          kosztów (km × spalanie × cena). Poniżej {LOW_UTILIZATION_PCT}%: {UTILIZATION_HINT}.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Brak aut w tym okresie.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {rows.map((r) => (
            <li key={r.vehicle.id} className={`${cardClass} flex flex-col gap-2 p-4`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">
                  {r.vehicle.name} <span className="text-xs font-normal text-faint">{r.vehicle.plate}</span>
                </span>
                <span className={`text-2xl font-semibold tabular ${r.low ? "text-warn" : ""}`}>{r.pct === null ? "—" : `${nf(1).format(r.pct)}%`}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-raised" role="presentation">
                <div className={`h-full rounded-full ${r.low ? "bg-warn" : "bg-accent"}`} style={{ width: `${Math.min(100, r.pct ?? 0)}%` }} />
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-muted">Dni z rezerwacją</dt>
                  <dd className="tabular">{`${r.daysUsed} / ${r.daysTotal}`}</dd>
                </div>
                <div>
                  <dt className="text-muted">Km</dt>
                  <dd className="tabular">{r.km === null ? "—" : nf(0).format(r.km)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Koszt</dt>
                  <dd className="tabular">{money(r.cost)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Koszt / km</dt>
                  <dd className="tabular">{money(r.costPerKm)}</dd>
                </div>
              </dl>
              {r.low && <p className="text-xs text-warn">Wykorzystanie poniżej {LOW_UTILIZATION_PCT}%: {UTILIZATION_HINT}.</p>}
            </li>
          ))}
        </ul>
      )}
      <a href={`/raporty/eksport?rodzaj=wykorzystanie&od=${period.from}&do=${period.to}`} className={buttonClass({ variant: "secondary" })} download>
        <DownloadIcon className="size-4" /> CSV: wykorzystanie
      </a>
    </section>
  );
}
