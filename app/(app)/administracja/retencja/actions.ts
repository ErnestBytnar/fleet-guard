"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";

export type RetentionState = { error: string } | null;

// Ustawienia retencji (D-060) przez public.set_retention(): baza sprawdza rolę admina, okres 13–120 i komentarz.
// Włączenie jest nieodwracalne w skutkach (pseudonimizacja w nocnym cronie), więc wymaga potwierdzenia.
const Input = z.object({
  enabled: z.boolean(),
  months: z.coerce.number().int("Okres w pełnych miesiącach.").min(13, "Najmniej 13 miesięcy.").max(120, "Najwyżej 120 miesięcy."),
  comment: z.string().trim().min(10, "Komentarz: co najmniej 10 znaków (dlaczego zmiana).").max(500, "Komentarz: najwyżej 500 znaków."),
  confirm: z.boolean(),
});

export async function saveRetention(_prev: RetentionState, formData: FormData): Promise<RetentionState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Retencję ustawia administrator floty." };
  const input = Input.safeParse({
    enabled: formData.get("enabled") === "1",
    months: formData.get("months"),
    comment: formData.get("comment") ?? "",
    confirm: formData.get("confirm") === "1",
  });
  if (!input.success) return { error: input.error.issues[0]?.message ?? "Sprawdź pola." };
  if (input.data.enabled && !input.data.confirm) return { error: "Zaznacz, że rozumiesz nieodwracalność pseudonimizacji." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_retention", { p_enabled: input.data.enabled, p_months: input.data.months, p_comment: input.data.comment });
  if (error) {
    console.warn("retention: save failed", { code: error.code });
    return { error: error.code === "42501" ? "Brak uprawnień." : error.code === "22023" ? "Sprawdź okres i komentarz." : "Nie udało się zapisać." };
  }
  revalidatePath("/administracja/retencja");
  redirect("/administracja/retencja?zapisano=1");
}
