import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { formatParam, parseRuleParams, type RuleParams } from "@/lib/rules/params";
import { ruleByCode } from "@/lib/rules/registry";
import type { AlertDraft } from "@/lib/rules/types";
import { activeVersions, listRuleVersions } from "@/lib/rules/version-queries";
import { parseWhatIfPeriod, WHAT_IF_MAX_MONTHS, type WhatIfChange } from "@/lib/rules/what-if";
import { runWhatIf } from "@/lib/rules/what-if-run";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, warsawMonth } from "@/lib/time";
import { SaveVersionForm } from "./save-form";

export const metadata: Metadata = { title: "Progi reguły · Fleet Guard" };

const CHANGE_LABELS: Record<WhatIfChange, string> = { removed: "znika", added: "nowy", changed: "zmienia się" };
const CHANGE_TONES: Record<WhatIfChange, "ok" | "warn" | "accent"> = { removed: "ok", added: "warn", changed: "accent" };

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

// Testowanie progów reguły na historii (D-052): podgląd (GET, niczego nie zapisuje) i zapis nowej wersji osobnym
// przyciskiem z komentarzem. Tylko admin.
export default async function RulePage({ params, searchParams }: { params: Promise<{ kod: string }>; searchParams: Promise<Query> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const { kod } = await params;
  const rule = ruleByCode(kod);
  if (!rule) notFound();
  const query = await searchParams;
  const now = new Date();

  const supabase = await createClient();
  const versions = await listRuleVersions(supabase, rule.code);
  const active = activeVersions(versions).get(rule.code);
  const activeParams: RuleParams = active?.params ?? Object.fromEntries(rule.params.map((p) => [p.key, p.default]));
  const activeVersion = active?.version ?? 1;

  const period = parseWhatIfPeriod(one(query.od), one(query.do), warsawMonth(now));
  const requested = one(query.podglad) === "1";
  const fromQuery = Object.fromEntries(rule.params.map((p) => [p.key, one(query[`p_${p.key}`])]));
  const proposedRaw = Object.fromEntries(rule.params.map((p) => [p.key, fromQuery[p.key] === undefined ? activeParams[p.key] : Number(String(fromQuery[p.key]).replace(",", "."))]));
  const proposed = parseRuleParams(rule.params, proposedRaw);
  const sameAsActive = proposed !== null && rule.params.every((p) => proposed[p.key] === activeParams[p.key]);

  const preview = requested && period && proposed ? await runWhatIf(rule.code, proposed, period.from, period.to, now) : null;
  const saved = one(query.zapisano);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <Link href="/administracja/reguly" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Reguły wykrywania
      </Link>
      <div>
        <p className="font-mono text-xs text-faint">
          {rule.code} · aktywna wersja {activeVersion}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{rule.title}</h1>
      </div>
      {saved && <Notice tone="success" title={`Zapisano wersję ${saved}.`}>Nowe progi działają od następnego uruchomienia reguł.</Notice>}

      {rule.params.length === 0 ? (
        <Notice tone="info" title="Ta reguła nie ma progów liczbowych.">Nie ma czego testować; wersja 1 zostaje.</Notice>
      ) : (
        <form method="get" className={`${cardClass} flex flex-col gap-4 p-5`}>
          <input type="hidden" name="podglad" value="1" />
          <h2 className="text-base font-semibold">Podgląd na historii</h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted">Od miesiąca</span>
              <input type="month" name="od" defaultValue={period?.from ?? one(query.od)} pattern="\d{4}-\d{2}" required className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted">Do miesiąca</span>
              <input type="month" name="do" defaultValue={period?.to ?? one(query.do)} pattern="\d{4}-\d{2}" required className={inputClass} />
            </label>
          </div>
          <p className="-mt-2 text-xs text-faint">Pełne miesiące, najwyżej {WHAT_IF_MAX_MONTHS}.</p>
          {rule.params.map((p) => (
            <label key={p.key} className="flex flex-col gap-1 text-sm">
              <span className="flex justify-between gap-3">
                <span>{p.label}</span>
                <span className="text-xs text-muted">
                  teraz <Nums>{formatParam(p, activeParams[p.key] ?? p.default)}</Nums>
                </span>
              </span>
              <input
                type="number"
                name={`p_${p.key}`}
                defaultValue={String(proposedRaw[p.key] ?? p.default)}
                min={p.min}
                max={p.max}
                step={p.step}
                inputMode="decimal"
                required
                className={inputClass}
              />
              <span className="text-xs text-faint">
                {p.unit ? `${p.unit}, ` : ""}od {p.min.toLocaleString("pl-PL")} do {p.max.toLocaleString("pl-PL")}
              </span>
            </label>
          ))}
          {requested && !period && <Notice tone="error" title={`Okres: pełne miesiące, od 1 do ${WHAT_IF_MAX_MONTHS}, nie później niż bieżący.`} />}
          {requested && !proposed && <Notice tone="error" title="Któryś próg jest poza zakresem." />}
          <button type="submit" className={buttonClass({ size: "lg", block: true })}>
            Pokaż podgląd
          </button>
          <p className="text-xs text-faint">Podgląd niczego nie zapisuje i nie zmienia alertów.</p>
        </form>
      )}

      {preview && !preview.ok && (
        <Notice tone="error" title={preview.reason === "not_configured" ? "Podgląd wymaga klucza serwera (jak silnik reguł)." : "Nie udało się policzyć podglądu."} />
      )}
      {preview?.ok && proposed && period && (
        <section className={`${cardClass} flex flex-col gap-4 p-5`}>
          <h2 className="text-base font-semibold">
            Wynik: <Nums>{`${period.from} – ${period.to}`}</Nums>
          </h2>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <Tile label="przy obecnych progach" value={preview.diff.currentCount} />
            <Tile label="przy nowych progach" value={preview.diff.proposedCount} />
            <Tile label="różnic" value={preview.diff.items.length} />
          </dl>
          {preview.diff.items.length === 0 ? (
            <p className="text-sm text-muted">Bez różnic: te same alerty przy obu zestawach progów.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {preview.diff.items.map((item) => {
                const draft = (item.proposed ?? item.current) as AlertDraft;
                const vehicle = preview.vehicles.get(draft.vehicleId);
                return (
                  <li key={item.key} className="flex flex-col gap-1 py-3">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={CHANGE_TONES[item.change]}>{CHANGE_LABELS[item.change]}</Badge>
                      <span className="text-sm font-medium">{vehicle ? `${vehicle.name} ${vehicle.plate}` : "auto"}</span>
                    </span>
                    <span className="text-xs text-muted">
                      <Nums>{`${formatDateTime(draft.period.start)} – ${formatDateTime(draft.period.end)}`}</Nums>
                    </span>
                    <details className="text-sm">
                      <summary className="cursor-pointer text-xs text-accent">Opis alertu</summary>
                      <p className="mt-1 text-muted">{draft.explanation}</p>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
          {sameAsActive ? (
            <Notice tone="info" title="To są progi aktywnej wersji.">Zmień próg, żeby zapisać nową wersję.</Notice>
          ) : (
            <SaveVersionForm code={rule.code} params={proposed} nextVersion={activeVersion + 1} />
          )}
        </section>
      )}

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Historia wersji</h2>
        <ul className="flex flex-col divide-y divide-line">
          {versions.map((v) => (
            <li key={v.version} className="flex flex-col gap-1 py-3 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={v.version === activeVersion ? "accent" : "muted"}>wersja {v.version}</Badge>
                <span className="text-xs text-muted">
                  <Nums>{formatDateTime(v.createdAt)}</Nums>
                  {v.author ? ` · ${v.author}` : ""}
                </span>
              </span>
              {rule.params.length > 0 && (
                <span className="text-xs text-muted">
                  <Nums>{rule.params.map((p) => `${p.label}: ${formatParam(p, v.params[p.key] ?? p.default)}`).join(" · ")}</Nums>
                </span>
              )}
              <span>{v.comment}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-raised p-3">
      <dd className="text-2xl font-semibold tabular">{value}</dd>
      <dt className="text-xs text-muted">{label}</dt>
    </div>
  );
}
