"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { OdometerInput } from "@/lib/reservations/input";
import { runRules } from "@/lib/rules/engine";
import { createClient } from "@/lib/supabase/server";
import { missingEvOdometer } from "@/lib/vehicles/odometer";

export type ActionState = { error: string } | null;

const AdminCheckInForm = z.object({
  reservationId: z.guid({ error: "Nie znaleziono tej rezerwacji." }),
  km: OdometerInput,
  reason: z
    .string({ error: "Podaj powód zwrotu." })
    .trim()
    .min(10, { error: "Powód: co najmniej 10 znaków." })
    .max(500, { error: "Powód: najwyżej 500 znaków." }),
});

// Zwrot auta przez admina za osobę, która nie wpisała go sama (admin_check_in, F4). Funkcja bazy sprawdza rolę,
// status rezerwacji, licznik i zakaz zwrotu własnej rezerwacji tą drogą; tu walidacja wejścia i komunikat.
export async function adminCheckIn(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Zwrot za inną osobę wpisuje tylko administrator." };
  const form = AdminCheckInForm.safeParse({
    reservationId: formData.get("reservationId"),
    km: formData.get("km") ?? "",
    reason: formData.get("reason") ?? "",
  });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź wpisane wartości." };

  const supabase = await createClient();
  const missing = await missingEvOdometer(supabase, form.data.reservationId, form.data.km);
  if (missing) return { error: missing };
  const { error } = await supabase.rpc("admin_check_in", {
    p_reservation_id: form.data.reservationId,
    p_odometer_km: form.data.km,
    p_reason: form.data.reason,
  });
  if (error) {
    console.warn("reservations: admin_check_in failed", { code: error.code });
    return { error: error.code === "42501" ? "Własną rezerwację zwracasz zwykłym zwrotem w „Moje”." : dbErrorMessage(error.code) };
  }
  // Zwrot przez admina zawsze daje alert R-09 (D-034): reguły po wysłaniu odpowiedzi, jak przy zwykłym zwrocie.
  after(() => runRules("return").then(() => undefined));
  revalidatePath("/zwroty");
  revalidatePath("/zajetosc");
  revalidatePath("/alerty");
  redirect("/zwroty?zwrocono=1");
}
