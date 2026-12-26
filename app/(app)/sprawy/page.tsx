import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronRightIcon, ShieldIcon } from "@/components/ui/icons";
import { Nums } from "@/components/ui/nums";
import { buttonClass, cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { listCases } from "@/lib/cases/queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { NewCaseForm } from "./forms";

export const metadata: Metadata = { title: "Sprawy · Fleet Guard" };

// Teczki spraw (D-055): tylko admin. Sprawa zbiera alerty, notatki i eksporty PDF ze skrótem do weryfikacji.
export default async function CasesPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const cases = await listCases(await createClient());

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Sprawy</h1>
          <p className="mt-1 text-sm text-muted">Teczka zbiera alerty, notatki i wyjaśnienia; eksport PDF ma skrót SHA-256 zapisany w dzienniku.</p>
        </div>
        <Link href="/sprawy/weryfikacja" className={buttonClass({ variant: "secondary" })}>
          <ShieldIcon className="size-4" /> Weryfikacja PDF
        </Link>
      </div>

      {cases.length === 0 ? (
        <EmptyState icon={<ShieldIcon className="size-6" />} title="Nie ma jeszcze spraw">
          Załóż sprawę poniżej albo z ekranu alertu.
        </EmptyState>
      ) : (
        <ul className={`${cardClass} divide-y divide-line`}>
          {cases.map((c) => (
            <li key={c.id}>
              <Link href={`/sprawy/${c.id}`} className="flex items-center gap-3 p-3.5 hover:bg-raised">
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={c.status === "open" ? "warn" : "muted"}>{c.status === "open" ? "otwarta" : "zamknięta"}</Badge>
                    <span className="text-xs text-faint">
                      <Nums>{`alerty: ${c.alertCount}`}</Nums>
                    </span>
                  </span>
                  <span className="truncate font-medium">{c.title}</span>
                  <span className="text-xs text-muted">
                    <Nums>{formatDateTime(c.createdAt)}</Nums> · {c.createdBy}
                  </span>
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-faint" />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Nowa sprawa</h2>
        <NewCaseForm />
      </section>
    </div>
  );
}
