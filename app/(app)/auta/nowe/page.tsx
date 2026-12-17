import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { VehicleFormView } from "../vehicle-form";

export const metadata: Metadata = { title: "Nowe auto · Fleet Guard" };

export default async function NewVehiclePage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/auta" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Auta
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Nowe auto</h1>
      <section className={`${cardClass} p-5`}>
        <VehicleFormView />
      </section>
    </div>
  );
}
