import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { HEALTH_LABELS, healthChecks, type HealthStatus } from "@/lib/health/checks";
import { loadHealth } from "@/lib/health/queries";
import { createClient } from "@/lib/supabase/server";
import { tessieConfig } from "@/lib/tessie/config";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "Zdrowie danych · Fleet Guard" };

const TONES: Record<HealthStatus, "ok" | "warn" | "danger" | "muted"> = { ok: "ok", warn: "warn", problem: "danger", off: "muted" };
const BORDER: Record<HealthStatus, string> = { ok: "border-l-ok", warn: "border-l-warn", problem: "border-l-danger", off: "border-l-line-strong" };

function tessieEnabled(): boolean {
  try {
    return tessieConfig() !== null;
  } catch {
    return false;
  }
}

// Zdrowie danych (D-059): czy źródła danych są świeże i kompletne (import CSV, Tessie, cron, reguły).
export default async function HealthPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const now = new Date();
  const checks = healthChecks(await loadHealth(await createClient(), now, tessieEnabled()), formatDateTime);
  const worst = checks.some((c) => c.status === "problem") ? "problem" : checks.some((c) => c.status === "warn") ? "warn" : "ok";

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Zdrowie danych</h1>
          <p className="mt-1 text-sm text-muted">Czy dane, na których działają reguły, są świeże i kompletne.</p>
        </div>
        <Badge tone={TONES[worst]}>{`ogólnie: ${HEALTH_LABELS[worst]}`}</Badge>
      </div>
      <ul className="flex flex-col gap-3">
        {checks.map((c) => (
          <li key={c.key} className={`${cardClass} flex flex-col gap-1.5 border-l-4 p-4 ${BORDER[c.status]}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">{c.title}</h2>
              <Badge tone={TONES[c.status]}>{HEALTH_LABELS[c.status]}</Badge>
            </div>
            <p className="text-sm">{c.summary}</p>
            {c.details.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-muted">
                {c.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
