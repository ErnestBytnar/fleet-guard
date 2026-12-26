import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { EXPLANATION_MAX, explanationBadge, listMyAlerts } from "@/lib/alerts/explanations";
import { getViewer } from "@/lib/auth/viewer";
import { RULE_TITLES } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { ExplanationForm } from "./form";

export const metadata: Metadata = { title: "Wyjaśnienie · Fleet Guard" };

// Szczegół alertu dla osoby powiązanej (D-054): bez danych źródłowych i bez innych osób; formularz wyjaśnienia,
// dopóki alert jest otwarty.
export default async function ExplanationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "employee" && viewer.role !== "admin") redirect("/");
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const alert = (await listMyAlerts(supabase)).find((a) => a.alertId === id);
  if (!alert) notFound();
  const saved = (await searchParams).zapisano === "1";
  const badge = explanationBadge(alert);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/wyjasnienia" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Wyjaśnienia
      </Link>
      {saved && <Notice tone="success" title="Wyjaśnienie zapisane." />}
      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          <span className="font-mono text-xs text-faint">{alert.ruleCode}</span>
        </span>
        <h1 className="text-lg font-semibold leading-tight">{RULE_TITLES[alert.ruleCode] ?? alert.ruleCode}</h1>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Auto</dt>
            <dd>{alert.vehicle}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Okres</dt>
            <dd>
              <Nums>{`${formatDateTime(alert.start)} – ${formatDateTime(alert.end)}`}</Nums>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted">Dlaczego widzisz ten alert</dt>
            <dd>{alert.basis}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted">
          Alert dotyczy auta i okresu: nie wskazuje winnego.
          {alert.othersCount > 0 ? ` W danych alertu są też inne osoby (${alert.othersCount}); ich danych tu nie pokazujemy.` : ""}
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        {alert.status === "open" ? (
          <ExplanationForm alertId={alert.alertId} body={alert.body} max={EXPLANATION_MAX} />
        ) : (
          <>
            <h2 className="text-base font-semibold">Alert zamknięty</h2>
            {alert.body ? (
              <p className="whitespace-pre-line text-sm leading-relaxed">{alert.body}</p>
            ) : (
              <p className="text-sm text-muted">Bez Twojego wyjaśnienia.</p>
            )}
          </>
        )}
        {alert.bodyUpdatedAt && (
          <p className="text-xs text-faint">
            Ostatnia zmiana <Nums>{formatDateTime(alert.bodyUpdatedAt)}</Nums>
          </p>
        )}
      </section>
    </div>
  );
}
