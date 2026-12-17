"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { HandoverToken } from "@/lib/handover/qr";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { OdometerInput } from "@/lib/reservations/input";
import { createClient } from "@/lib/supabase/server";

export type HandoverState = { error: string } | null;

const Form = z.object({ token: HandoverToken, km: OdometerInput });

// Wydanie po kodzie QR (D-043) sesją admina. check_out_by_token sprawdza rolę, jednorazowość kodu i te same warunki
// co samodzielny odbiór (okno, licznik, zajętość); wydanie trafia do dziennika z adminem jako autorem.
export async function checkOutByToken(_prev: HandoverState, formData: FormData): Promise<HandoverState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Auto po kodzie wydaje tylko administrator." };
  const form = Form.safeParse({ token: formData.get("token"), km: formData.get("km") ?? "" });
  if (!form.success) {
    const issue = form.error.issues[0];
    return { error: issue?.path[0] === "km" ? issue.message : "Kod jest nieważny." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("check_out_by_token", { p_token: form.data.token, p_odometer_km: form.data.km });
  if (error) {
    console.warn("handover: check_out_by_token failed", { code: error.code });
    return { error: dbErrorMessage(error.code) };
  }
  revalidatePath("/zajetosc");
  revalidatePath("/zwroty");
  redirect(`/wydanie/${form.data.token}?wydano=1`);
}
