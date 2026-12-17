import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { EmptyState } from "@/components/ui/empty-state";
import { DownloadIcon, ReportIcon, UploadIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { listImports, listTransactions } from "@/lib/fuel/queries";
import { COST_VIEW_LABELS, COST_VIEWS, costPeriod, costView, loadCostData, type CostCell, type CostView, type CostViewKind } from "@/lib/reports/costs";
import { EXPORT_KINDS } from "@/lib/reports/exports";
import { createClient } from "@/lib/supabase/server";
import { addMonths, formatDateTime, isLocalMonth, monthBounds, warsawMonth } from "@/lib/time";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Raporty · Fleet Guard" };

const MONTHS = 12;
const Query = z.object({
  miesiac: z.string().refine(isLocalMonth).optional().catch(undefined),
  od: z.string().optional().catch(undefined),
  do: z.string().optional().catch(undefined),
  widok: z.enum(COST_VIEWS).optional().catch(undefined),
});

const MONTH_NAMES = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const nf = (digits: number) => new Intl.NumberFormat("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const EXPORT_LABELS: Record<(typeof EXPORT_KINDS)[number], string> = { transakcje: "Transakcje", rezerwacje: "Rezerwacje", alerty: "Alerty" };

// Raport miesięczny dla księgowości i admina: transakcje kartami z przypisaniem do rezerwacji, eksport CSV.
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") redirect("/");
  const query = Query.parse(await searchParams);

  const current = warsawMonth(new Date());
  const months = Array.from({ length: MONTHS }, (_, i) => addMonths(current, -i));
  const month = query.miesiac && months.includes(query.miesiac) ? query.miesiac : current;
  const [from, to] = monthBounds(month);

  const supabase = await createClient();
  const period = costPeriod(query.od, query.do, new Date());
  const [transactions, imports, costs] = await Promise.all([
    listTransactions(supabase, from, to),
    listImports(supabase, 3),
    "error" in period ? Promise.resolve(null) : loadCostData(supabase, period.start, period.end),
  ]);
  const totalLiters = transactions.reduce((s, t) => s + t.liters, 0);
  const totalAmount = transactions.reduce((s, t) => s + t.amountPln, 0);
  const uncovered = transactions.filter((t) => !t.reservationId).length;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Raporty</h1>
          <p className="mt-1 text-sm text-muted">Transakcje kartami paliwowymi i eksport CSV do Excela.</p>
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
            const active = m === month;
            return (
              <li key={m}>
                <Link
                  href={m === current ? "/raporty" : `/raporty?miesiac=${m}`}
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

      {/* Pusty miesiąc: jeden komunikat zamiast czterech kafelków z zerami. Eksport zostaje: rezerwacje i alerty
          mogą istnieć w miesiącu bez transakcji. */}
      {transactions.length === 0 ? (
        <EmptyState
          icon={<ReportIcon className="size-6" />}
          title={`Brak transakcji: ${monthLabel(month)}`}
        >
          Transakcje kartami paliwowymi pojawiają się po imporcie pliku CSV od operatora kart.
        </EmptyState>
      ) : (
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
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">Eksport CSV: <Nums>{monthLabel(month)}</Nums></h2>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {EXPORT_KINDS.map((kind) => (
            <a key={kind} href={`/raporty/eksport?rodzaj=${kind}&miesiac=${month}`} className={buttonClass({ variant: "secondary" })} download>
              <DownloadIcon className="size-4" /> {EXPORT_LABELS[kind]}
            </a>
          ))}
        </div>
        <p className="text-xs text-faint">UTF-8 ze znacznikiem BOM, średnik, przecinek dziesiętny: otwiera się poprawnie w polskim Excelu.</p>
      </section>

      {transactions.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted">Transakcje kartami: <Nums>{monthLabel(month)}</Nums></h2>
          <ul className={`${cardClass} divide-y divide-line md:hidden`}>
            {transactions.map((t) => (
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
                {transactions.map((t) => (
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
        </section>
      )}

      <CostsSection period={period} view={costs ? costView(query.widok ?? "osoba-auto", costs) : null} kind={query.widok ?? "osoba-auto"} month={query.miesiac} />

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

// Raporty kosztów (D-044, D-045): rodzaj raportu i okres od–do (formularz GET, działa bez JS), tabela z wierszem SUMA
// i eksport CSV tego samego widoku.
function cellText(cell: CostCell): string {
  if (cell.kind === "text") return cell.value ?? "";
  if (cell.kind === "date") return formatDateTime(cell.value);
  if (cell.value == null) return "—";
  return `${nf(cell.decimals).format(cell.value)}${cell.unit ? ` ${cell.unit}` : ""}`;
}

function CostsSection({
  period,
  view,
  kind,
  month,
}: {
  period: ReturnType<typeof costPeriod>;
  view: CostView | null;
  kind: CostViewKind;
  month?: string;
}) {
  const from = "error" in period ? "" : period.from;
  const to = "error" in period ? "" : period.to;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="costs-title">
      <div>
        <h2 id="costs-title" className="text-sm font-medium text-muted">Koszty przejazdów</h2>
        <p className="text-xs text-faint">Szacunek: km × spalanie auta na 100 km × cena. Rozliczenie kosztów, nie ocena jazdy.</p>
      </div>
      <form method="get" action="/raporty" className="grid grid-cols-2 gap-3 sm:grid-cols-[1.3fr_1fr_1fr_auto] sm:items-end">
        {month && <input type="hidden" name="miesiac" value={month} />}
        <label className="col-span-2 flex flex-col gap-1.5 text-xs text-muted sm:col-span-1">
          Rodzaj raportu
          <select name="widok" defaultValue={kind} className={inputClass}>
            {COST_VIEWS.map((v) => (
              <option key={v} value={v}>
                {COST_VIEW_LABELS[v]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Od
          <input type="date" name="od" defaultValue={from} required className={`${inputClass} tabular`} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Do
          <input type="date" name="do" defaultValue={to} required className={`${inputClass} tabular`} />
        </label>
        <button type="submit" className={`${buttonClass({ variant: "secondary" })} col-span-2 sm:col-span-1`}>
          Pokaż
        </button>
      </form>

      {"error" in period ? (
        <Notice tone="warning" title={period.error} />
      ) : !view || (view.rows.length === 0) ? (
        <p className="text-sm text-muted">Brak danych w tym okresie.</p>
      ) : (
        <>
          <div className={`${cardClass} overflow-x-auto`}>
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
          <p className="text-xs text-faint">Ceny bieżące, bez historii zmian. Tabelę na telefonie przewiniesz w bok.</p>
          <a href={`/raporty/eksport?rodzaj=koszty&widok=${kind}&od=${from}&do=${to}`} className={buttonClass({ variant: "secondary" })} download>
            <DownloadIcon className="size-4" /> CSV: {COST_VIEW_LABELS[kind]}
          </a>
        </>
      )}
    </section>
  );
}
