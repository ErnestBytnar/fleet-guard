import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { getVehicle, signedPhotoUrls } from "@/lib/vehicles/queries";
import { ActiveForm, VehicleFormView } from "../vehicle-form";
import { VehiclePhoto } from "../vehicle-photo";

export const metadata: Metadata = { title: "Auto · Fleet Guard" };

const Params = z.object({ id: z.guid() });
const Flash = z.object({
  zapisano: z.literal("1").optional().catch(undefined),
  aktywowano: z.literal("1").optional().catch(undefined),
  wylaczono: z.literal("1").optional().catch(undefined),
  zdjecie: z.literal("blad").optional().catch(undefined),
});

export default async function VehiclePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const parsed = Params.safeParse(await params);
  if (!parsed.success) notFound();
  const flash = Flash.parse(await searchParams);

  const supabase = await createClient();
  const vehicle = await getVehicle(supabase, parsed.data.id);
  if (!vehicle) notFound();
  const photos = await signedPhotoUrls(supabase, [vehicle.photoPath]);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/auta" className="-my-3 -ml-1 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Auta
      </Link>
      {flash.zapisano && <Notice tone="success" title="Zapisano." />}
      {flash.zdjecie && <Notice tone="warning" title="Auto zapisane, ale zdjęcia nie udało się wgrać. Spróbuj ponownie." />}
      {flash.aktywowano && <Notice tone="success" title="Auto włączone do rezerwowania." />}
      {flash.wylaczono && <Notice tone="success" title="Auto wyłączone z rezerwowania." />}

      <div className="flex items-center gap-4">
        <VehiclePhoto url={vehicle.photoPath ? photos.get(vehicle.photoPath) : undefined} name={vehicle.name} className="size-24" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{vehicle.name}</h1>
          <p className="font-mono text-sm text-faint">{vehicle.plate}</p>
        </div>
      </div>

      <section className={`${cardClass} p-5`}>
        <VehicleFormView vehicle={vehicle} />
      </section>
      <section className={`${cardClass} p-5`}>
        <ActiveForm vehicleId={vehicle.id} active={vehicle.isActive} />
      </section>
    </div>
  );
}
