import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertIcon, BoltIcon, CarIcon, CheckIcon, ChevronRightIcon, FuelIcon, KeyIcon, UsersIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { ALERT_STATUS_LABELS, ALERT_STATUS_TONES, LOW_WEIGHT_RULES } from "@/lib/alerts/labels";
import { listAlerts, type AlertStatus } from "@/lib/alerts/queries";
import { getViewer } from "@/lib/auth/viewer";
import { RULE_TITLES } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, formatRange } from "@/lib/time";
import { RunRulesForm } from "./forms";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Alerty · Fleet Guard" };

const FILTERS = [
  { key: "otwarte", label: "Otwarte", status: "open" },
  { key: "zamkniete", label: "Zamknięte", status: "closed" },
  { key: "wszystkie", label: "Wszystkie", status: undefined },
] as const satisfies readonly { key: string; label: string; status: AlertStatus | undefined }[];

// Skróty admina do ekranów bez miejsca w dolnym pasku (najwyżej 5 pozycji).
const ADMIN_TOOLS = [
  { href: "/auta", label: "Auta", hint: "dane, zdjęcia, wyłączanie", Icon: CarIcon },
  { href: "/zwroty", label: "Auta wydane", hint: "zwrot przez admina", Icon: KeyIcon },
  { href: "/tessie", label: "Tesla", hint: "synchronizacja z Tessie", Icon: BoltIcon },
  { href: "/uzytkownicy", label: "Użytkownicy", hint: "role i zaproszenia", Icon: UsersIcon },
] as const;

const Query = z.object({
  stan: z.enum(["otwarte", "zamkniete", "wszystkie"]).optional().catch(undefined),
  nowe: z.coerce.number().int().min(0).optional().catch(undefined),
});

// Alerty z reguł (analiza §4): dotyczą auta i okresu, nie osoby. Admin zamyka je z komentarzem; księgowość czyta.
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") redirect("/");
  const query = Query.parse(await searchParams);
  const filter = FILTERS.find((f) => f.key === (query.stan ?? "otwarte"))!;

  const supabase = await createClient();
  const alerts = await listAlerts(supabase, { status: filter.status });
  const now = new Date();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Alerty</h1>
          <p className="mt-1 text-sm text-muted">Rozbieżności w danych auta i okresu. Alert nie wskazuje winnego: to punkt do sprawdzenia.</p>
        </div>
        {viewer.role === "admin" && <RunRulesForm />}
      </div>

      {viewer.role === "admin" && (
        <nav aria-label="Narzędzia administratora">
          <ul className="grid grid-cols-3 gap-2">
            {ADMIN_TOOLS.map(({ href, label, hint, Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  className={`${cardClass} flex h-full min-h-11 flex-col gap-2 p-3 transition-colors hover:border-line-strong hover:bg-raised sm:flex-row sm:items-center sm:gap-3`}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                    <Icon className="size-4.5" />
                  </span>
                  <span className="flex min-w-0 flex-col leading-tight">
                    <span className="text-sm font-medium">{label}</span>
                    <span className="hidden truncate text-xs text-faint sm:block">{hint}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {query.nowe !== undefined && (
        <Notice tone={query.nowe > 0 ? "warning" : "success"} title={query.nowe > 0 ? `Reguły sprawdzone: nowe alerty: ${query.nowe}.` : "Reguły sprawdzone: brak nowych alertów."} />
      )}

      <nav aria-label="Stan alertów">
        <ul className="flex gap-2">
          {FILTERS.map((f) => {
            const active = f.key === filter.key;
            return (
              <li key={f.key}>
                <Link
                  href={f.key === "otwarte" ? "/alerty" : `/alerty?stan=${f.key}`}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center rounded-full border px-3.5 text-sm font-medium transition-colors ${
                    active ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
                  }`}
                >
                  {f.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {alerts.length === 0 ? (
        filter.status === "open" ? (
          <EmptyState tone="ok" icon={<CheckIcon className="size-6" />} title="Brak otwartych alertów.">
            Reguły sprawdzają dane po imporcie transakcji, synchronizacji Tesli i&nbsp;zwrocie auta.
          </EmptyState>
        ) : (
          <EmptyState icon={<AlertIcon className="size-6" />} title="Brak alertów." />
        )
      ) : (
        <ul className="flex flex-col gap-3">
          {alerts.map((a) => (
            <li key={a.id}>
              <Link href={`/alerty/${a.id}`} className={`${cardClass} flex items-start gap-3 p-4 transition-colors hover:border-line-strong`}>
                {/* Stan widać po kolorze ikony; etykieta stanu tylko w widoku „Wszystkie”, gdzie stany są wymieszane. */}
                <span
                  className={`grid size-10 shrink-0 place-items-center rounded-xl ${a.status === "open" ? "bg-warn-soft text-warn" : "bg-raised text-faint"}`}
                >
                  {a.vehicle.kind === "ev" ? <BoltIcon /> : <FuelIcon />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-medium leading-snug">{RULE_TITLES[a.ruleCode] ?? a.ruleCode}</span>
                  <span className="text-sm text-muted">
                    <span className="font-mono text-xs text-faint">{a.ruleCode}</span> · {a.vehicle.name}{" "}
                    <span className="font-mono text-xs text-faint">{a.vehicle.plate}</span>
                  </span>
                  <span className="text-sm text-muted">
                    <Nums>{formatRange(a.start, a.end, now)}</Nums>
                  </span>
                  <span className="line-clamp-2 text-sm text-faint tabular-nums">{a.explanation}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-faint">
                    {!filter.status && <Badge tone={ALERT_STATUS_TONES[a.status]}>{ALERT_STATUS_LABELS[a.status]}</Badge>}
                    {LOW_WEIGHT_RULES.has(a.ruleCode) && <Badge tone="muted">słaby sygnał</Badge>}
                    <span>
                      Utworzono <Nums>{formatDateTime(a.createdAt)}</Nums>
                      {a.closedAt && (
                        <>
                          {" "}
                          · zamknięto <Nums>{formatDateTime(a.closedAt)}</Nums>
                        </>
                      )}
                    </span>
                  </span>
                </span>
                <ChevronRightIcon className="mt-1 size-4 shrink-0 text-faint" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
