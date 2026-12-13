"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { closeErrorMessage } from "@/lib/alerts/labels";
import { getViewer } from "@/lib/auth/viewer";
import { runRules } from "@/lib/rules/engine";
import { createClient } from "@/lib/supabase/server";

export type AlertActionState = { error: string } | null;

// Uruchomienie reguł przyciskiem admina. Zapis alertów i tak robi serwer kluczem secret (record_alerts),
// a ponowne uruchomienie nie tworzy duplikatów; kontrola roli tutaj chroni przed niepotrzebnym obciążeniem.
export async function runRulesNow(): Promise<AlertActionState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Reguły uruchamia administrator floty." };
  const result = await runRules();
  if (!result.ok) {
    return {
      error:
        result.reason === "not_configured"
          ? "Brak klucza serwera do uruchamiania reguł (SUPABASE_SECRET_KEY). Skontaktuj się z osobą wdrażającą aplikację."
          : "Nie udało się uruchomić reguł. Spróbuj ponownie za chwilę.",
    };
  }
  revalidatePath("/alerty");
  redirect(`/alerty?nowe=${result.inserted}`);
}

const CloseForm = z.object({
  alertId: z.guid(),
  comment: z
    .string()
    .trim()
    .min(10, "Komentarz musi mieć co najmniej 10 znaków: co sprawdzono i z jakim wynikiem.")
    .max(2000, "Komentarz może mieć najwyżej 2000 znaków."),
});

// Zamknięcie z komentarzem przez public.close_alert(): baza sprawdza rolę admina, długość komentarza, stan alertu
// i to, że zamykający nie jest osobą powiązaną (Z-07).
export async function closeAlert(_prev: AlertActionState, formData: FormData): Promise<AlertActionState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Alerty zamyka administrator floty." };
  const form = CloseForm.safeParse({ alertId: formData.get("alertId"), comment: formData.get("comment") ?? "" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź komentarz." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("close_alert", { p_alert_id: form.data.alertId, p_comment: form.data.comment });
  if (error) {
    console.warn("alerts: close failed", { code: error.code });
    return { error: closeErrorMessage(error.code) };
  }
  revalidatePath("/alerty");
  redirect(`/alerty/${form.data.alertId}?zamknieto=1`);
}
