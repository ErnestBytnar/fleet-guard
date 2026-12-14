"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { cardClass, inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { formatDateTime } from "@/lib/time";
import { importFuel, type ImportState } from "./actions";
import { Nums } from "@/components/ui/nums";

const n = (value: number) => new Intl.NumberFormat("pl-PL").format(value);

function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (count === 1) return one;
  return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
}

function Report({ state }: { state: Extract<NonNullable<ImportState>, { report: unknown }> }) {
  const { report, rules } = state;
  const at = report.previousImportedAt ? formatDateTime(report.previousImportedAt) : null;
  return (
    <section className={`${cardClass} flex flex-col gap-4 p-5`} aria-live="polite">
      <div>
        <h2 className="text-lg font-semibold">Raport importu</h2>
        <p className="truncate text-sm text-muted">{report.fileName}</p>
      </div>
      <dl className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl bg-ok-soft p-3">
          <dt className="text-xs text-muted">Nowe</dt>
          <dd className="tabular text-2xl font-semibold">{n(report.inserted)}</dd>
        </div>
        <div className="rounded-xl bg-raised p-3">
          <dt className="text-xs text-muted">Już były</dt>
          <dd className="tabular text-2xl font-semibold">{n(report.duplicates)}</dd>
        </div>
        <div className={`rounded-xl p-3 ${report.rejected > 0 ? "bg-danger-soft" : "bg-raised"}`}>
          <dt className="text-xs text-muted">Odrzucone</dt>
          <dd className="tabular text-2xl font-semibold">{n(report.rejected)}</dd>
        </div>
      </dl>

      {report.previousImports > 0 && (
        <Notice tone="warning" title="Ten plik był już wgrany.">
          Ostatnio {at}. Transakcje, które już były w bazie, nie zostały dodane drugi raz.
        </Notice>
      )}
      {report.duplicates > 0 && report.previousImports === 0 && (
        <Notice tone="info" title={`${n(report.duplicates)} ${plural(report.duplicates, "transakcja była", "transakcje były", "transakcji było")} już w bazie.`}>
          Ta sama transakcja (auto, karta, chwila, litry, kwota) w innym pliku nie tworzy duplikatu. Linie: {report.duplicateLines.slice(0, 20).join(", ")}
          {report.duplicateLines.length > 20 ? "…" : ""}
        </Notice>
      )}

      {"inserted" in rules ? (
        report.inserted > 0 && (
          <Notice tone={rules.inserted > 0 ? "warning" : "success"} title={rules.inserted > 0 ? `Reguły: ${n(rules.inserted)} ${plural(rules.inserted, "nowy alert", "nowe alerty", "nowych alertów")}.` : "Reguły: brak nowych alertów."}>
            {rules.inserted > 0 ? <Link className="text-accent underline-offset-2 hover:underline" href="/alerty">Przejdź do alertów</Link> : null}
          </Notice>
        )
      ) : (
        <Notice tone="warning" title="Transakcje zapisane, ale reguł nie uruchomiono.">
          {rules.skipped === "not_configured" ? "Brak klucza serwera do uruchamiania reguł (SUPABASE_SECRET_KEY)." : "Spróbuj „Uruchom reguły” na stronie alertów."}
        </Notice>
      )}

      {report.errors.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Odrzucone wiersze</h3>
          <p className="text-xs text-muted">Popraw je w pliku i wgraj go ponownie: poprawne wiersze nie zostaną zdublowane.</p>
          <div className="max-h-80 overflow-auto rounded-xl border border-line">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-raised text-xs text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Linia</th>
                  <th scope="col" className="px-3 py-2 font-medium">Błąd</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.errors.map((e) => (
                  <tr key={e.line}>
                    <td className="tabular px-3 py-2 align-top">{e.line}</td>
                    <td className="px-3 py-2">
                      <Nums>{e.message}</Nums>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

export function ImportForm() {
  const [state, formAction] = useActionState(importFuel, null);
  return (
    <div className="flex flex-col gap-5">
      <form action={formAction} className={`${cardClass} flex flex-col gap-4 p-5`}>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Plik CSV od operatora kart</span>
          <input name="file" type="file" accept=".csv,text/csv" required className={`${inputClass} py-2.5 file:mr-3 file:rounded-lg file:border-0 file:bg-raised file:px-3 file:py-1.5 file:text-sm file:text-fg`} />
          <span className="text-xs text-muted">
            UTF-8, średnik jako separator, najwyżej 1 MB. Kolumny: data_czas; nr_rejestracyjny; karta_ostatnie_4; stacja; litry; kwota_pln; podpis.
          </span>
        </label>
        {state && "error" in state && <Notice tone="error" title={state.error} />}
        <SubmitButton pendingLabel="Wgrywanie…">Wgraj plik</SubmitButton>
      </form>
      {state && "report" in state && <Report state={state} />}
    </div>
  );
}
