"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { importFuelFile, type ImportReport } from "@/lib/fuel/import-file";
import { runRules } from "@/lib/rules/engine";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { createClient } from "@/lib/supabase/server";

// Rules: wynik uruchomienia reguł po imporcie (nowe alerty), albo informacja, że nie uruchomiono.
export type ImportState =
  | { error: string }
  | { report: ImportReport; rules: { inserted: number } | { skipped: "not_configured" | "failed" } }
  | null;

const UploadForm = z.object({
  file: z
    .instanceof(File, { message: "Wybierz plik CSV." })
    .refine((f) => f.size > 0, "Wybierz plik CSV.")
    .refine((f) => f.size <= 1_000_000, "Plik może mieć najwyżej 1 MB."),
});

// Import pliku operatora kart sesją admina: public.import_fuel_transactions() sprawdza rolę (42501 dla innych),
// waliduje wiersze ponownie i deduplikuje. Kontrola roli tutaj to tylko szybszy komunikat.
export async function importFuel(_prev: ImportState, formData: FormData): Promise<ImportState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Import transakcji jest dostępny dla administratora floty." };
  const form = UploadForm.safeParse({ file: formData.get("file") });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Wybierz plik CSV." };

  const supabase = await createClient();
  const bytes = new Uint8Array(await form.data.file.arrayBuffer());
  const outcome = await importFuelFile((fn, args) => supabase.rpc(fn, args), form.data.file.name, bytes);
  if (!outcome.ok) {
    if ("message" in outcome) return { error: outcome.message };
    console.warn("fuel import failed", { code: outcome.dbCode });
    return { error: dbErrorMessage(outcome.dbCode) };
  }

  // Reguły od razu po imporcie: alerty z nowych transakcji widać bez czekania. Błąd reguł nie cofa importu.
  const rules = outcome.report.inserted > 0 ? await runRules("import") : ({ ok: true, inserted: 0, evaluated: 0 } as const);
  revalidatePath("/import");
  revalidatePath("/raporty");
  revalidatePath("/alerty");
  return { report: outcome.report, rules: rules.ok ? { inserted: rules.inserted } : { skipped: rules.reason } };
}
