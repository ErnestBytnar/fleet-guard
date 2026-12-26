"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { getReservationForAdmin } from "@/lib/reservations/admin";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { localTimeError } from "@/lib/reservations/input";
import { createClient } from "@/lib/supabase/server";
import { localToInstant, toTstzRange } from "@/lib/time";

export type AdminReservationState = { error: string } | null;

// Zmiany cudzych (i własnych przyszłych) rezerwacji przez admina (D-048) sesją admina. Granicą są funkcje bazy:
// admin_change_upcoming_reservation (przyszła: przeniesienie albo anulowanie) i admin_amend_reservation (rozpoczęta:
// skrócenie do teraz albo anulowanie). Tu walidacja wejścia i czytelny komunikat; komentarz trafia do rezerwacji.

const Reason = z
  .string({ error: "Podaj powód zmiany." })
  .trim()
  .min(10, { error: "Powód: co najmniej 10 znaków." })
  .max(500, { error: "Powód: najwyżej 500 znaków." });
const Id = z.guid({ error: "Nie znaleziono rezerwacji." });

async function requireAdmin(): Promise<AdminReservationState> {
  const viewer = await getViewer();
  return viewer.role === "admin" ? null : { error: "Cudze rezerwacje zmienia administrator." };
}

function message(code: string | undefined, what: "change" | "amend"): string {
  if (code === "42501" && what === "amend") return "Własnej rezerwacji nie poprawiasz w ten sposób; poprawia ją inny administrator.";
  if (code === "FG009") return "Rezerwacja już się rozpoczęła. Odśwież stronę: dostępne są skrócenie i anulowanie.";
  return dbErrorMessage(code);
}

function done(id: string, flag: string): never {
  revalidatePath("/rezerwacje");
  revalidatePath("/zajetosc");
  revalidatePath("/auta");
  revalidatePath("/moje");
  redirect(`/rezerwacje/${id}?${flag}=1`);
}

const ChangeForm = z.object({
  reservationId: Id,
  vehicleId: z.guid({ error: "Wybierz auto." }),
  startDate: z.string().max(10),
  startTime: z.string().max(5),
  endDate: z.string().max(10),
  endTime: z.string().max(5),
  reason: Reason,
});

export async function changeUpcoming(_prev: AdminReservationState, formData: FormData): Promise<AdminReservationState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const form = ChangeForm.safeParse(Object.fromEntries(["reservationId", "vehicleId", "startDate", "startTime", "endDate", "endTime", "reason"].map((k) => [k, formData.get(k) ?? ""])));
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź formularz." };
  const f = form.data;

  const start = localToInstant(f.startDate, f.startTime);
  if (!start.ok) return { error: localTimeError(start, f.startDate, f.startTime, "początku") };
  const end = localToInstant(f.endDate, f.endTime);
  if (!end.ok) return { error: localTimeError(end, f.endDate, f.endTime, "końca") };
  if (end.instant <= start.instant) return { error: "Koniec musi być po początku." };

  const supabase = await createClient();
  const current = await getReservationForAdmin(supabase, f.reservationId);
  if (!current) return { error: "Nie znaleziono rezerwacji." };
  const vehicleChanged = f.vehicleId !== current.vehicle.id;
  const periodChanged = start.instant.getTime() !== current.start.getTime() || end.instant.getTime() !== current.end.getTime();
  if (!vehicleChanged && !periodChanged) return { error: "Zmień auto albo termin." };

  const { error } = await supabase.rpc("admin_change_upcoming_reservation", {
    p_reservation_id: f.reservationId,
    p_vehicle_id: vehicleChanged ? f.vehicleId : null,
    p_period: periodChanged ? toTstzRange(start.instant, end.instant) : null,
    p_cancel: false,
    p_reason: f.reason,
  });
  if (error) {
    console.warn("reservations: admin change failed", { code: error.code });
    return { error: message(error.code, "change") };
  }
  done(f.reservationId, "zmieniono");
}

const CancelForm = z.object({ reservationId: Id, reason: Reason });

export async function cancelUpcoming(_prev: AdminReservationState, formData: FormData): Promise<AdminReservationState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const form = CancelForm.safeParse({ reservationId: formData.get("reservationId"), reason: formData.get("reason") ?? "" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź formularz." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_change_upcoming_reservation", {
    p_reservation_id: form.data.reservationId,
    p_vehicle_id: null,
    p_period: null,
    p_cancel: true,
    p_reason: form.data.reason,
  });
  if (error) {
    console.warn("reservations: admin cancel failed", { code: error.code });
    return { error: message(error.code, "change") };
  }
  done(form.data.reservationId, "anulowano");
}

const AmendForm = z.object({ reservationId: Id, mode: z.enum(["cancel", "end_now"]), reason: Reason });

// Rozpoczęta, nieodebrana: anulowanie albo zakończenie teraz (skrócenie), przez admin_amend_reservation (D-040).
export async function amendStarted(_prev: AdminReservationState, formData: FormData): Promise<AdminReservationState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const form = AmendForm.safeParse({ reservationId: formData.get("reservationId"), mode: formData.get("mode"), reason: formData.get("reason") ?? "" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź formularz." };

  const supabase = await createClient();
  let period: string | null = null;
  if (form.data.mode === "end_now") {
    const current = await getReservationForAdmin(supabase, form.data.reservationId);
    if (!current) return { error: "Nie znaleziono rezerwacji." };
    const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    if (now <= current.start) return { error: "Rezerwacja jeszcze się nie zaczęła: anuluj ją zamiast kończyć." };
    period = toTstzRange(current.start, now);
  }
  const { error } = await supabase.rpc("admin_amend_reservation", {
    p_reservation_id: form.data.reservationId,
    p_period: period,
    p_cancel: form.data.mode === "cancel",
    p_reason: form.data.reason,
  });
  if (error) {
    console.warn("reservations: admin amend failed", { code: error.code });
    return { error: message(error.code, "amend") };
  }
  done(form.data.reservationId, form.data.mode === "cancel" ? "anulowano" : "zakonczono");
}
