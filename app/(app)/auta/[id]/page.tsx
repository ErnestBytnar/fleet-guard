import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { Nums } from "@/components/ui/nums";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { getVehicle, listVehiclePrices, missingData, signedPhotoUrls } from "@/lib/vehicles/queries";
import { listActiveReservations } from "@/lib/reservations/admin";
import { formatRange, warsawDate } from "@/lib/time";
import { ActiveForm, VehicleFormView } from "../vehicle-form";
import { FuelCards, ParkingPlace, PriceHistory } from "../vehicle-extras";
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
  const [photos, reservations, prices] = await Promise.all([
    signedPhotoUrls(supabase, [vehicle.photoPath]),
    listActiveReservations(supabase, { vehicleId: vehicle.id }),
    listVehiclePrices(supabase, vehicle.id),
  ]);
  const now = new Date();
  const missing = missingData(vehicle);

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
          <Link href={`/auta/${vehicle.id}/naklejka`} className="mt-1 inline-flex min-h-11 items-center text-sm text-accent underline-offset-2 hover:underline">
            Naklejka QR do auta
          </Link>
          <Link href={`/auta/${vehicle.id}/os-czasu`} className="ml-4 mt-1 inline-flex min-h-11 items-center text-sm text-accent underline-offset-2 hover:underline">
            Oś czasu
          </Link>
        </div>
      </div>

      {missing.length > 0 && (
        <Notice tone="warning" title={`Brakuje: ${missing.join(", ")}.`}>
          Bez karty tankowania dają alert do sprawdzenia, bez spalania i ceny auto wypada z raportu kosztów, bez miejsca
          postoju formularz rezerwacji nie pokaże mapy.
        </Notice>
      )}

      <section className={`${cardClass} p-5`}>
        <VehicleFormView vehicle={vehicle} />
      </section>
      <section className={`${cardClass} flex flex-col gap-3 p-5`} aria-labelledby="vehicle-prices">
        <h2 id="vehicle-prices" className="font-semibold">
          Historia cen
        </h2>
        <PriceHistory vehicleId={vehicle.id} unit={vehicle.kind === "ice" ? "l" : "kWh"} today={warsawDate(now)} entries={prices} />
      </section>
      {vehicle.kind === "ice" && (
        <section className={`${cardClass} flex flex-col gap-3 p-5`} aria-labelledby="vehicle-cards">
          <h2 id="vehicle-cards" className="font-semibold">
            Karty paliwowe
          </h2>
          <FuelCards vehicleId={vehicle.id} cards={vehicle.cards} />
        </section>
      )}
      <section className={`${cardClass} flex flex-col gap-3 p-5`} aria-labelledby="vehicle-parking">
        <h2 id="vehicle-parking" className="font-semibold">
          Miejsce postoju
        </h2>
        <ParkingPlace vehicleId={vehicle.id} parking={vehicle.parking} />
      </section>
      <section className={`${cardClass} flex flex-col gap-3 p-5`} aria-labelledby="vehicle-reservations">
        <div className="flex items-center justify-between gap-3">
          <h2 id="vehicle-reservations" className="font-semibold">
            Aktywne rezerwacje <span className="tabular text-muted">({reservations.length})</span>
          </h2>
          {reservations.length > 0 && (
            <Link href={`/rezerwacje?auto=${vehicle.id}`} className="text-sm text-accent underline-offset-2 hover:underline">
              Wszystkie
            </Link>
          )}
        </div>
        {reservations.length === 0 ? (
          <p className="text-sm text-muted">Brak: auto można wyłączyć z rezerwowania.</p>
        ) : (
          <>
            <p className="text-sm text-muted">Przed wyłączeniem auta przenieś te rezerwacje na inne auto albo je anuluj (z powodem).</p>
            <ul className="divide-y divide-line text-sm">
              {reservations.slice(0, 5).map((r) => (
                <li key={r.id}>
                  <Link href={`/rezerwacje/${r.id}`} className="flex min-h-11 items-center justify-between gap-3 py-2 hover:text-accent">
                    <span>
                      <Nums>{formatRange(r.start, r.end, now)}</Nums> · {r.person}
                    </span>
                    <ChevronRightIcon className="size-4 shrink-0 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className={`${cardClass} p-5`}>
        <ActiveForm vehicleId={vehicle.id} active={vehicle.isActive} />
      </section>
    </div>
  );
}
