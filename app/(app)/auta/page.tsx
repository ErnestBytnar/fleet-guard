import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ChevronRightIcon, PlusIcon } from "@/components/ui/icons";
import { buttonClass, cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { BODY_LABELS } from "@/lib/vehicles/input";
import { listAllVehicles, missingData, signedPhotoUrls } from "@/lib/vehicles/queries";
import { VehiclePhoto } from "./vehicle-photo";

export const metadata: Metadata = { title: "Auta · Fleet Guard" };

const nf = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });

// Lista aut dla admina (D-044): zdjęcie, dane do kosztów, stan. Usuwania nie ma: wyłączenie zachowuje historię.
export default async function VehiclesPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const supabase = await createClient();
  const vehicles = await listAllVehicles(supabase);
  const photos = await signedPhotoUrls(supabase, vehicles.map((v) => v.photoPath));

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Auta</h1>
          <p className="mt-1 text-sm text-muted">Dane aut, zdjęcia, spalanie i ceny do raportu kosztów.</p>
        </div>
        <Link href="/auta/nowe" className={buttonClass()}>
          <PlusIcon className="size-4" /> Dodaj
        </Link>
      </div>

      <ul className={`${cardClass} divide-y divide-line`}>
        {vehicles.map((v) => {
          const unit = v.kind === "ice" ? "l" : "kWh";
          return (
            <li key={v.id}>
              <Link href={`/auta/${v.id}`} className={`flex items-center gap-3 p-3.5 hover:bg-raised ${v.isActive ? "" : "opacity-60"}`}>
                <VehiclePhoto url={v.photoPath ? photos.get(v.photoPath) : undefined} name={v.name} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{v.name}</span>
                    {!v.isActive && <Badge tone="muted">wyłączone</Badge>}
                    {v.isActive && missingData(v).length > 0 && <Badge tone="warn">niekompletne</Badge>}
                  </span>
                  <span className="block font-mono text-xs text-faint">{v.plate}</span>
                  <span className="block text-xs text-muted">
                    {v.bodyType ? BODY_LABELS[v.bodyType] : "nadwozie —"} · {v.kind === "ev" ? "elektryczne" : "spalinowe"} ·{" "}
                    <span className="tabular">{v.consumption != null ? `${nf.format(v.consumption)} ${unit}/100 km` : "spalanie —"}</span> ·{" "}
                    <span className="tabular">{v.price != null ? `${nf.format(v.price)} zł/${unit}` : "cena —"}</span>
                  </span>
                </span>
                <ChevronRightIcon className="size-5 shrink-0 text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
