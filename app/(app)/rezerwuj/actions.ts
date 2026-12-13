"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { canDrive, getViewer } from "@/lib/auth/viewer";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { buildPeriod, ReservationInput, type Field } from "@/lib/reservations/input";
import { getBusyPeriods } from "@/lib/reservations/queries";
import { createClient } from "@/lib/supabase/server";
import { formatRange, toTstzRange } from "@/lib/time";

export type ReserveState = { error: string; field?: Field; conflicts?: string[] } | null;

const FIELDS = ["vehicleId", "start", "startDate", "startTime", "duration", "endDate", "endTime", "purpose"] as const;

// Rezerwacja sesją użytkownika: RLS (tylko dla siebie, aktywne auto), trigger progów i EXCLUDE w bazie są granicą;
// walidacja tutaj daje tylko szybszy i czytelniejszy komunikat.
export async function createReservation(_prev: ReserveState, formData: FormData): Promise<ReserveState> {
  const viewer = await getViewer();
  if (!canDrive(viewer.role)) return { error: "Twoja rola nie pozwala rezerwować aut." };

  const raw = Object.fromEntries(FIELDS.map((key) => [key, formData.get(key) ?? undefined]));
  const parsed = ReservationInput.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = String(issue?.path[0] ?? "");
    const field: Field | undefined = path === "vehicleId" || path === "purpose" || path === "duration" ? path : path ? "start" : undefined;
    return { error: issue?.message ?? "Sprawdź formularz.", field };
  }

  const input = parsed.data;
  const period = buildPeriod(input, new Date());
  if (!period.ok) return { error: period.message, field: period.field };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservations")
    .insert({
      vehicle_id: input.vehicleId,
      user_id: viewer.id,
      period: toTstzRange(period.start, period.end),
      purpose: input.purpose,
    })
    .select("id")
    .single();

  if (error || !data) {
    if (error?.code === "23P01") {
      // Kolizja: pokazujemy zajęte okresy tego auta (sama zajętość, bez osób, wymaganie 8).
      const now = new Date();
      const busy = await getBusyPeriods(supabase, period.start, period.end).catch(() => []);
      const conflicts = busy
        .filter((b) => b.vehicleId === input.vehicleId)
        .map((b) => formatRange(b.start, b.end, now));
      return { error: "Auto jest zajęte w tym czasie.", field: "start", conflicts };
    }
    console.warn("reservations: insert failed", { code: error?.code ?? "no_data" });
    return { error: dbErrorMessage(error?.code) };
  }

  revalidatePath("/moje");
  revalidatePath("/zajetosc");
  redirect(`/moje/${data.id}?zapisano=1`);
}
