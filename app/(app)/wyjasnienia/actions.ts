"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { EXPLANATION_MAX, listMyAlerts } from "@/lib/alerts/explanations";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";

export type ExplanationState = { error: string } | null;

// Wyjaśnienie osoby powiązanej (D-054) sesją pracownika: RLS i trigger w bazie pilnują autora, otwartego alertu
// i powiązania; tu walidacja i czytelny komunikat. Jedno wyjaśnienie na alert: pierwszy zapis dodaje, kolejny poprawia.
const Input = z.object({
  alertId: z.guid(),
  body: z.string().trim().min(1, "Napisz wyjaśnienie.").max(EXPLANATION_MAX, `Najwyżej ${EXPLANATION_MAX} znaków.`),
});

export async function saveExplanation(_prev: ExplanationState, formData: FormData): Promise<ExplanationState> {
  const viewer = await getViewer();
  if (!viewer.role) return { error: "Zaloguj się ponownie." };
  const input = Input.safeParse({ alertId: formData.get("alertId"), body: formData.get("body") ?? "" });
  if (!input.success) return { error: input.error.issues[0]?.message ?? "Sprawdź wyjaśnienie." };

  const supabase = await createClient();
  const alert = (await listMyAlerts(supabase)).find((a) => a.alertId === input.data.alertId);
  if (!alert || alert.status !== "open") return { error: "Alert jest zamknięty albo nie dotyczy Ciebie: wyjaśnienia nie da się zapisać." };

  const { error } =
    alert.body === null
      ? await supabase.from("alert_explanations").insert({ alert_id: alert.alertId, body: input.data.body })
      : await supabase.from("alert_explanations").update({ body: input.data.body }).eq("alert_id", alert.alertId).eq("user_id", viewer.id);
  if (error) {
    console.warn("explanations: save failed", { code: error.code });
    return { error: error.code === "42501" ? "Alert jest zamknięty albo nie dotyczy Ciebie." : "Nie udało się zapisać wyjaśnienia. Spróbuj ponownie." };
  }
  revalidatePath("/wyjasnienia");
  redirect(`/wyjasnienia/${alert.alertId}?zapisano=1`);
}
