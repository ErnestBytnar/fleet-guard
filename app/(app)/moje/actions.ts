"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { handoverQrDataUrl } from "@/lib/handover/qr";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { OdometerInput } from "@/lib/reservations/input";
import { runRules } from "@/lib/rules/engine";
import { createClient } from "@/lib/supabase/server";
import { missingEvOdometer } from "@/lib/vehicles/odometer";

export type ActionState = { error: string } | null;

const ReservationId = z.guid();
const OdometerForm = z.object({ km: OdometerInput });

// Wydanie, zwrot i anulowanie przez funkcje bazy (check_out, check_in, cancel_reservation) sesją użytkownika.
// Funkcje same sprawdzają właściciela, rolę, okna czasowe i licznik; tu tylko walidacja wejścia i komunikat.
// Identyfikator rezerwacji przychodzi z ukrytego pola formularza (nie z .bind() w komponencie klienta): działa też
// bez JS, a i tak jest walidowany i sprawdzany przez bazę (cudza rezerwacja = P0002).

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

async function odometerAction(fn: "check_out" | "check_in", formData: FormData): Promise<ActionState> {
  const checked = await guard(formData.get("reservationId"));
  if (!checked || "error" in checked) return checked;
  const form = OdometerForm.safeParse({ km: formData.get("km") ?? "" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź stan licznika." };

  const supabase = await createClient();
  const missing = await missingEvOdometer(supabase, checked.id, form.data.km);
  if (missing) return { error: missing };
  const { error } = await supabase.rpc(fn, { p_reservation_id: checked.id, p_odometer_km: form.data.km });
  if (error) {
    console.warn(`reservations: ${fn} failed`, { code: error.code });
    return { error: dbErrorMessage(error.code) };
  }
  // Po zwrocie: reguły na nowych odczytach (np. luka licznika, R-04) po wysłaniu odpowiedzi, żeby nie wydłużać
  // ścieżki pracownika. Wynik (także brak klucza) nie dotyczy pracownika; alerty widzi admin.
  if (fn === "check_in") after(() => runRules("return").then(() => undefined));
  done(checked.id, fn === "check_out" ? "wydano" : "zwrocono");
}

export async function checkOut(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return odometerAction("check_out", formData);
}

export async function checkIn(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return odometerAction("check_in", formData);
}

// Kod QR do wydania przez admina (D-043). Baza tworzy token tylko dla osoby z rezerwacji i tylko w oknie odbioru;
// nowy kod unieważnia poprzedni. Token nie trafia do logów.
export type QrState = { error: string } | { qr: string } | null;

export async function showHandoverQr(_prev: QrState, formData: FormData): Promise<QrState> {
  const checked = await guard(formData.get("reservationId"));
  if (!checked || "error" in checked) return checked;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_handover_token", { p_reservation_id: checked.id });
  const token = z.string().regex(/^[0-9a-f]{64}$/).safeParse(data);
  if (error || !token.success) {
    console.warn("reservations: issue_handover_token failed", { code: error?.code ?? "parse" });
    return { error: dbErrorMessage(error?.code) };
  }
  return { qr: await handoverQrDataUrl(token.data) };
}

export async function cancelReservation(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const checked = await guard(formData.get("reservationId"));
  if (!checked || "error" in checked) return checked;
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_reservation", { p_reservation_id: checked.id });
  if (error) {
    console.warn("reservations: cancel failed", { code: error.code });
    return { error: dbErrorMessage(error.code) };
  }
  done(checked.id, "anulowano");
}
