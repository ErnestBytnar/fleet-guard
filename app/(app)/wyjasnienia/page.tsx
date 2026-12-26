import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertIcon, ChevronRightIcon } from "@/components/ui/icons";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { explanationBadge, listMyAlerts } from "@/lib/alerts/explanations";
import { getViewer } from "@/lib/auth/viewer";
import { RULE_TITLES } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";
import { formatRange } from "@/lib/time";

export const metadata: Metadata = { title: "Wyjaśnienia · Fleet Guard" };

// Alerty, w których jestem osobą powiązaną (D-054): tylko auto, okres i reguła, bez danych innych osób (maskowanie
// w bazie). Alert nie wskazuje winnego; wyjaśnienie pomaga administratorowi zamknąć sprawę.
export default async function ExplanationsPage() {
  const viewer = await getViewer();
  if (viewer.role !== "employee" && viewer.role !== "admin") redirect("/");
  const supabase = await createClient();
  const alerts = await listMyAlerts(supabase);
  const now = new Date();

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Wyjaśnienia</h1>
        <p className="mt-1 text-sm text-muted">
          Alerty dotyczące aut i okresów, w których jest Twoja rezerwacja albo wpis. Alert nie wskazuje winnego: jeśli wiesz, co się
          stało, napisz krótkie wyjaśnienie. Możesz je poprawiać, dopóki alert jest otwarty.
        </p>
      </div>
      {alerts.length === 0 ? (
        <EmptyState icon={<AlertIcon className="size-6" />} title="Nie ma alertów do wyjaśnienia">
          Gdy reguła wykryje rozbieżność w okresie Twojej rezerwacji, zobaczysz ją tutaj.
        </EmptyState>
      ) : (
        <ul className={`${cardClass} divide-y divide-line`}>
          {alerts.map((a) => {
            const badge = explanationBadge(a);
            return (
              <li key={a.alertId}>
                <Link href={`/wyjasnienia/${a.alertId}`} className="flex items-center gap-3 p-3.5 hover:bg-raised">
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <span className="font-mono text-xs text-faint">{a.ruleCode}</span>
                    </span>
                    <span className="font-medium leading-tight">{RULE_TITLES[a.ruleCode] ?? a.ruleCode}</span>
                    <span className="text-xs text-muted">
                      {a.vehicle} · <Nums>{formatRange(a.start, a.end, now)}</Nums>
                    </span>
                  </span>
                  <ChevronRightIcon className="size-4 shrink-0 text-faint" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
