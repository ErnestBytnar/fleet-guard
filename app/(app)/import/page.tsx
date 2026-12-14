import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { listImports } from "@/lib/fuel/queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { ImportForm } from "./import-form";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Import transakcji · Fleet Guard" };

// Import pliku operatora kart (wymaganie 5): tylko admin. Wiersze błędne formalnie odrzucone z numerem linii,
// podejrzane zaimportowane (ocenia je silnik reguł), ten sam plik drugi raz nie tworzy duplikatów.
export default async function ImportPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const supabase = await createClient();
  const imports = await listImports(supabase, 10);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <Link href="/raporty" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Raporty
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import transakcji paliwowych</h1>
        <p className="mt-1 text-sm text-muted">
          Plik od operatora kart. Błędne wiersze wrócą z numerem linii; nietypowe (np. tankowanie poza rezerwacją) zostaną zapisane i ocenione przez reguły.
        </p>
      </div>

      <ImportForm />

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-muted">Ostatnie importy</h2>
        {imports.length === 0 ? (
          <p className="text-sm text-faint">Jeszcze nic nie wgrano.</p>
        ) : (
          <ul className={`${cardClass} divide-y divide-line`}>
            {imports.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{i.fileName}</span>
                <span className="text-xs text-muted">
                  <Nums>{formatDateTime(i.importedAt)}</Nums>
                </span>
                <span className="w-full text-xs text-muted">
                  <span className="tabular">{i.inserted}</span> nowych · <span className="tabular">{i.duplicate}</span> już było ·{" "}
                  <span className={i.rejected > 0 ? "text-danger" : undefined}>
                    <span className="tabular">{i.rejected}</span> odrzuconych
                  </span>
                  {i.importedBy ? ` · ${i.importedBy}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
