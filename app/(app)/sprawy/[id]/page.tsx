import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { buttonClass, cardClass } from "@/components/ui/styles";
import { getAlert, listAlerts } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { NOT_GUILT } from "@/lib/cases/dossier";
import { getCase } from "@/lib/cases/queries";
import { RULE_TITLES } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { AddAlertForm, CaseStatusForm, NoteForm, RemoveAlertForm } from "../forms";

export const metadata: Metadata = { title: "Sprawa · Fleet Guard" };

const Flash = z.object({
  zapisano: z.literal("1").optional().catch(undefined),
  dodano: z.literal("1").optional().catch(undefined),
  notatka: z.literal("1").optional().catch(undefined),
  alert: z.literal("0").optional().catch(undefined),
});

export default async function CasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const id = z.guid().safeParse((await params).id);
  if (!id.success) notFound();
  const flash = Flash.parse(await searchParams);
  const supabase = await createClient();
  const detail = await getCase(supabase, id.data);
  if (!detail) notFound();
  const c = detail.case;
  const open = c.status === "open";
  const [alerts, candidates] = await Promise.all([
    Promise.all(detail.alertLinks.map(async (l) => ({ link: l, alert: await getAlert(supabase, l.alertId) }))),
    open ? listAlerts(supabase, { limit: 200 }) : Promise.resolve([]),
  ]);
  const linkedIds = new Set(detail.alertLinks.map((l) => l.alertId));
  const options = candidates
    .filter((a) => !linkedIds.has(a.id))
    .map((a) => ({ id: a.id, label: `${a.ruleCode} · ${a.vehicle.name} · ${formatDateTime(a.start)} · ${a.status === "open" ? "otwarty" : "zamknięty"}` }));

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/sprawy" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Sprawy
      </Link>
      {flash.zapisano && <Notice tone="success" title="Sprawa założona." />}
      {flash.alert && <Notice tone="error" title="Alertu nie dodano: jest już w innej otwartej sprawie." />}
      {flash.dodano && <Notice tone="success" title="Alert dodany do sprawy." />}
      {flash.notatka && <Notice tone="success" title="Notatka zapisana." />}

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={open ? "warn" : "muted"}>{open ? "otwarta" : "zamknięta"}</Badge>
        </div>
        <h1 className="text-xl font-semibold leading-tight">{c.title}</h1>
        {c.description && <p className="whitespace-pre-line text-sm leading-relaxed">{c.description}</p>}
        <p className="text-xs text-muted">
          Założona <Nums>{formatDateTime(c.createdAt)}</Nums> · {c.createdBy}
          {c.closedAt && (
            <>
              {" "}
              · zamknięta <Nums>{formatDateTime(c.closedAt)}</Nums> · {c.closedBy}
            </>
          )}
        </p>
        <p className="text-xs text-muted">{NOT_GUILT}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <form method="post" action={`/sprawy/${c.id}/pdf`} className="sm:w-56">
            <button type="submit" className={buttonClass({ block: true })} disabled={alerts.length === 0}>
              <DownloadIcon className="size-4" /> Pobierz PDF
            </button>
          </form>
          <div className="sm:w-56">
            <CaseStatusForm caseId={c.id} status={c.status} />
          </div>
        </div>
      </section>

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Alerty</h2>
        {alerts.length === 0 ? (
          <p className="text-sm text-faint">Brak. Dodaj alert, żeby wygenerować PDF.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {alerts.map(({ link, alert }) => (
              <li key={link.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
                {alert ? (
                  <Link href={`/alerty/${alert.id}`} className="flex min-w-0 flex-1 items-center gap-2 hover:text-accent">
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-medium">
                        <span className="font-mono text-xs text-faint">{alert.ruleCode}</span> {RULE_TITLES[alert.ruleCode] ?? alert.ruleCode}
                      </span>
                      <span className="text-xs text-muted">
                        {alert.vehicle.name} · <Nums>{`${formatDateTime(alert.start)} – ${formatDateTime(alert.end)}`}</Nums> · {alert.status === "open" ? "otwarty" : "zamknięty"}
                      </span>
                    </span>
                    <ChevronRightIcon className="size-4 shrink-0 text-faint" />
                  </Link>
                ) : (
                  <span className="flex-1 text-sm text-faint">Alert niedostępny</span>
                )}
                {open && <RemoveAlertForm caseId={c.id} linkId={link.id} />}
              </li>
            ))}
          </ul>
        )}
        {open && options.length > 0 && <AddAlertForm caseId={c.id} alerts={options} />}
      </section>

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Notatki</h2>
        {detail.notes.length === 0 ? (
          <p className="text-sm text-faint">Brak notatek.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {detail.notes.map((n) => (
              <li key={n.id} className="rounded-lg border border-line p-3">
                <p className="text-xs text-muted">
                  <Nums>{formatDateTime(n.createdAt)}</Nums> · {n.author}
                </p>
                <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
        {open && <NoteForm caseId={c.id} />}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">Eksporty PDF</h2>
        {detail.exports.length === 0 ? (
          <p className="text-xs text-faint">Brak eksportów.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-xs text-muted">
            {detail.exports.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2">
                <Nums>{`nr ${e.no} · ${formatDateTime(e.generatedAt)}`}</Nums>
                <span>· {e.generatedBy}</span>
                {e.sha256 ? (
                  <span className="font-mono break-all">
                    · {e.pages} str. · SHA-256 {e.sha256}
                  </span>
                ) : (
                  <span className="text-danger">· nieukończony (plik nie został wydany)</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
