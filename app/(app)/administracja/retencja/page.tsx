import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { loadRetention, RETENTION_TABLE_LABELS } from "@/lib/retention/queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { RetentionForm } from "./form";

export const metadata: Metadata = { title: "Retencja danych · Fleet Guard" };

// Retencja (D-060): stan, podgląd (tryb próbny, bez zmian), przebiegi z crona i zmiana ustawień z komentarzem.
export default async function RetentionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const saved = (await searchParams).zapisano === "1";
  const { settings, preview, runs } = await loadRetention(await createClient());
  const tables = Object.entries(preview.tables);
  const total = tables.reduce((s, [, t]) => s + t.rows, 0);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Retencja danych</h1>
          <p className="mt-1 text-sm text-muted">
            Pseudonimizacja danych starszych niż okres. Kwoty, litry, km, auto i dzień zostają, więc raporty się nie zmieniają. Rezerwacji i dziennika
            zmian nie ruszamy.
          </p>
        </div>
        <Badge tone={settings.enabled ? "warn" : "muted"}>{settings.enabled ? "włączona" : "wyłączona"}</Badge>
      </div>
      {saved && <Notice tone="success" title="Ustawienia zapisane." />}

      <section className={`${cardClass} flex flex-col gap-2 p-5`}>
        <h2 className="text-base font-semibold">Ustawienia</h2>
        <p className="text-sm">
          Okres: <Nums>{`${settings.months} miesięcy`}</Nums> · {settings.enabled ? "pseudonimizacja w nocnym cronie" : "nic nie jest zmieniane"}
        </p>
        <p className="text-xs text-muted">
          Ostatnia zmiana <Nums>{formatDateTime(settings.updatedAt)}</Nums>
          {settings.updatedBy ? ` · ${settings.updatedBy}` : ""}: {settings.comment}
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Podgląd (tryb próbny, bez zmian)</h2>
        <p className="text-sm">
          Dane sprzed <Nums>{formatDateTime(preview.cutoff)}</Nums>: <Nums>{`${total} wierszy do pseudonimizacji`}</Nums>
          {preview.blocked > 0 && <Nums>{`, ${preview.blocked} pominiętych (otwarty alert albo otwarta sprawa)`}</Nums>}.
        </p>
        {tables.length > 0 && (
          <ul className="flex flex-col gap-2 text-sm">
            {tables.map(([key, t]) => (
              <li key={key} className="flex flex-col">
                <span>
                  {RETENTION_TABLE_LABELS[key] ?? key}: <Nums>{String(t.rows)}</Nums>
                </span>
                <span className="text-xs text-muted">
                  <Nums>{Object.entries(t.months).sort(([a], [b]) => a.localeCompare(b)).map(([m, n]) => `${m}: ${n}`).join(" · ")}</Nums>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Zmień ustawienia</h2>
        <Notice tone="warning" title="Nieodwracalne">
          Po włączeniu nocny cron trwale usuwa dane z podglądu. Kopii zapasowej z tego okresu nie przywrócimy bez utraty późniejszych zmian.
        </Notice>
        <RetentionForm enabled={settings.enabled} months={settings.months} />
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">Przebiegi z crona</h2>
        {runs.length === 0 ? (
          <p className="text-xs text-faint">Brak przebiegów.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-xs text-muted">
            {runs.map((r) => (
              <li key={r.at.toISOString()}>
                <Nums>{`${formatDateTime(r.at)} · okres ${r.months} mies. · zmienione wiersze: ${r.rows}`}</Nums>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
