"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { OdometerInput } from "@/lib/reservations/input";
import { createClient } from "@/lib/supabase/server";

export type ActionState = { error: string } | null;

const ReservationId = z.uuid();
const OdometerForm = z.object({ km: OdometerInput });

// Wydanie, zwrot i anulowanie przez funkcje bazy (check_out, check_in, cancel_reservation) sesją użytkownika.
// Funkcje same sprawdzają właściciela, rolę, okna czasowe i licznik; tu tylko walidacja wejścia i komunikat.

async function guard(reservationId: unknown): Promise<{ id: string } | ActionState> {
  const viewer = await getViewer();
  if (!canDrive(viewer.role)) return { error: "Twoja rola nie pozwala odbierać ani zwracać aut." };
  const id = ReservationId.safeParse(reservationId);
  if (!id.success) return { error: "Nie znaleziono tej rezerwacji." };
  return { id: id.data };
}

function done(id: string, flag: string): never {
  revalidatePath("/moje");
  revalidatePath("/rezerwuj");
  revalidatePath("/zajetosc");
  redirect(`/moje/${id}?${flag}=1`);
}

async function odometerAction(fn: "check_out" | "check_in", reservationId: string, formData: FormData): Promise<ActionState> {
  const checked = await guard(reservationId);
  if (!checked || "error" in checked) return checked;
  const form = OdometerForm.safeParse({ km: formData.get("km") ?? "" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź stan licznika." };

  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, { p_reservation_id: checked.id, p_odometer_km: form.data.km });
  if (error) {
    console.warn(`reservations: ${fn} failed`, { code: error.code });
    return { error: dbErrorMessage(error.code) };
  }
  done(checked.id, fn === "check_out" ? "wydano" : "zwrocono");
}

export async function checkOut(reservationId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return odometerAction("check_out", reservationId, formData);
}

export async function checkIn(reservationId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  return odometerAction("check_in", reservationId, formData);
}

export async function cancelReservation(reservationId: string): Promise<ActionState> {
  const checked = await guard(reservationId);
  if (!checked || "error" in checked) return checked;
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_reservation", { p_reservation_id: checked.id });
  if (error) {
    console.warn("reservations: cancel failed", { code: error.code });
    return { error: dbErrorMessage(error.code) };
  }
  done(checked.id, "anulowano");
}
