import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronLeftIcon, ReportIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { listAllPurposes } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { PurposeRow } from "./forms";

export const metadata: Metadata = { title: "Cele rezerwacji · Fleet Guard" };

// Moderacja wspólnej listy celów (D-042, D-047): poprawa literówek i ukrywanie wpisów, których nie powinno być na
// liście (np. nazwisko, sprawa prywatna). Ukryty cel znika z formularza; rezerwacje zachowują swój tekst.
export default async function PurposesPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const supabase = await createClient();
  const purposes = await listAllPurposes(supabase);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Cele rezerwacji</h1>
        <p className="mt-1 text-sm text-muted">
          Wspólna lista w formularzu rezerwacji, najczęstsze na górze. Popraw literówkę albo ukryj wpis, którego nie powinno być
          na liście; rezerwacje zachowują swój cel.
        </p>
      </div>
      {purposes.length === 0 ? (
        <EmptyState icon={<ReportIcon className="size-6" />} title="Lista celów jest pusta">
          Cele dopisują się, gdy ktoś wybierze „Inne” w formularzu rezerwacji.
        </EmptyState>
      ) : (
        <ul className={`${cardClass} divide-y divide-line`}>
          {purposes.map((p) => (
            <PurposeRow key={p.id} {...p} />
          ))}
        </ul>
      )}
    </div>
  );
}
