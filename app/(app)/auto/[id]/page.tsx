import { redirect } from "next/navigation";
import { z } from "zod";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { listMyReservations } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { stickerTarget } from "@/lib/vehicles/sticker-target";

const Params = z.object({ id: z.guid() });

// Link z naklejki QR na aucie (ulepszenie 8): bez tokenu, tylko id auta. Bez sesji getViewer prowadzi do logowania
// z powrotem tutaj (D-046). Pracownik i admin: odbiór lub zwrot własnej rezerwacji tego auta albo formularz
// rezerwacji z tym autem; księgowość: zajętość.
export default async function VehicleStickerPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewer();
  const parsed = Params.safeParse(await params);
  if (!canDrive(viewer.role)) redirect("/zajetosc");
  if (!parsed.success) redirect("/rezerwuj");

  const supabase = await createClient();
  const active = await listMyReservations(supabase, viewer.id, "active");
  redirect(
    stickerTarget(
      active.map((r) => ({ id: r.id, vehicleId: r.vehicle.id, status: r.status, releasedAt: r.released_at, start: r.period.start, end: r.period.end })),
      parsed.data.id,
      new Date(),
    ),
  );
}
