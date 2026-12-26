"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { parseRuleParams } from "@/lib/rules/params";
import { ruleByCode } from "@/lib/rules/registry";
import { createClient } from "@/lib/supabase/server";

export type SaveVersionState = { error: string } | null;

// Zapis nowej wersji progów (D-052) sesją admina przez public.save_rule_version: kontrola roli, komentarz i klucze
// progów są w bazie; tu zakresy z opisu reguły i czytelny komunikat. Podgląd niczego nie zapisuje, zapis tylko tutaj.
const Input = z.object({
  code: z.string().regex(/^R-[0-9]{2}$/),
  params: z.string().max(2000),
  comment: z.string().trim().min(10, "Komentarz: co najmniej 10 znaków.").max(500, "Komentarz: najwyżej 500 znaków."),
});

export async function saveRuleVersion(_prev: SaveVersionState, formData: FormData): Promise<SaveVersionState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Progi reguł zmienia administrator." };
  const input = Input.safeParse({ code: formData.get("code"), params: formData.get("params"), comment: formData.get("comment") ?? "" });
  if (!input.success) return { error: input.error.issues[0]?.message ?? "Sprawdź formularz." };
  const rule = ruleByCode(input.data.code);
  if (!rule) return { error: "Nie ma takiej reguły." };
  let raw: unknown;
  try {
    raw = JSON.parse(input.data.params);
  } catch {
    raw = null;
  }
  const params = parseRuleParams(rule.params, raw);
  if (!params) return { error: "Progi poza dozwolonym zakresem. Zrób podgląd jeszcze raz." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_rule_version", { p_rule_code: rule.code, p_params: params, p_comment: input.data.comment });
  if (error) {
    console.warn("rules: save version failed", { code: error.code });
    if (error.code === "22023") return { error: "Progi są takie same jak w aktywnej wersji albo nie pasują do reguły." };
    if (error.code === "42501") return { error: "Progi reguł zmienia administrator." };
    return { error: "Nie udało się zapisać wersji. Spróbuj ponownie." };
  }
  revalidatePath("/administracja/reguly");
  redirect(`/administracja/reguly/${rule.code}?zapisano=${Number(data)}`);
}
