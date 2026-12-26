import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { getVehicle } from "@/lib/vehicles/queries";
import { vehicleStickerQrDataUrl, vehicleStickerUrl } from "@/lib/vehicles/sticker";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Naklejka QR · Fleet Guard" };

const Params = z.object({ id: z.guid() });

// Naklejka QR do druku (ulepszenie 8): admin drukuje i przykleja w aucie (np. na szybie od środka).
export default async function VehicleStickerPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const parsed = Params.safeParse(await params);
  if (!parsed.success) notFound();
  const supabase = await createClient();
  const vehicle = await getVehicle(supabase, parsed.data.id);
  if (!vehicle) notFound();
  const qr = await vehicleStickerQrDataUrl(vehicle.id);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href={`/auta/${vehicle.id}`} className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg print:hidden">
        <ChevronLeftIcon className="size-4" /> {vehicle.name}
      </Link>
      <div className="print:hidden">
        <h1 className="text-2xl font-semibold tracking-tight">Naklejka QR</h1>
        <p className="mt-1 text-sm text-muted">
          Po zeskanowaniu i zalogowaniu: odbiór albo zwrot własnej rezerwacji tego auta, a bez rezerwacji formularz z tym autem. Kod nie
          zawiera hasła ani tokenu, więc nie trzeba go chronić.
        </p>
      </div>

      {/* Biała karta także w ciemnym motywie: tak drukuje się i skanuje najpewniej. */}
      <section className="mx-auto flex w-full max-w-sm flex-col items-center gap-3 rounded-card border-2 border-black bg-white p-6 text-center text-black print:max-w-none print:border-4">
        <p className="text-lg font-semibold">Fleet Guard</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- data URL z serwera, bez optymalizacji obrazu */}
        <img src={qr} alt={`Kod QR auta ${vehicle.name}`} className="aspect-square w-full max-w-64" />
        <p className="text-xl font-bold">{vehicle.name}</p>
        <p className="font-mono text-lg">{vehicle.plate}</p>
        <p className="text-sm">Zeskanuj, żeby odebrać, zwrócić albo zarezerwować to auto.</p>
        <p className="break-all text-[10px] text-neutral-600">{vehicleStickerUrl(vehicle.id)}</p>
      </section>
      <div className="print:hidden">
        <PrintButton />
      </div>
    </div>
  );
}
