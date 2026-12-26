import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { VerifyForm } from "../forms";

export const metadata: Metadata = { title: "Weryfikacja PDF · Fleet Guard" };

// Weryfikacja eksportu teczki (D-055): skrót SHA-256 wgranego pliku porównany ze skrótami w case_exports.
export default async function VerifyPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/sprawy" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Sprawy
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Weryfikacja PDF</h1>
        <p className="mt-1 text-sm text-muted">
          Sprawdź, czy plik teczki jest dokładnie tym, który wygenerował Fleet Guard. Każda zmiana pliku, także ponowny zapis w innym programie,
          daje inny skrót.
        </p>
      </div>
      <section className={`${cardClass} p-5`}>
        <VerifyForm />
      </section>
    </div>
  );
}
