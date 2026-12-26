import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// Retencja w nocnym cronie (D-060). Vercel Hobby uruchamia cron raz na dobę, więc retencja działa w tym samym
// przebiegu co synchronizacja Tessie. Klucz secret: public.run_retention() ma EXECUTE tylko dla service_role, żeby
// nieodwracalnej zmiany nie dało się wywołać z sesji użytkownika (także admina). Przy enabled = false funkcja nic
// nie zmienia. Wynik: tylko liczby (bez danych).
export type RetentionCronResult = { status: "disabled" | "applied" | "not_configured" | "failed"; rows?: number; code?: string };

export async function runRetentionCron(): Promise<RetentionCronResult> {
  const admin = createAdminClient();
  if (!admin) return { status: "not_configured" };
  const { data, error } = await admin.rpc("run_retention");
  if (error) {
    console.error("Retencja: przebieg nieudany", { code: error.code });
    return { status: "failed", code: error.code };
  }
  const result = data as { enabled?: boolean; tables?: Record<string, { rows?: number }> } | null;
  if (!result?.enabled) return { status: "disabled" };
  const rows = Object.values(result.tables ?? {}).reduce((sum, t) => sum + (typeof t.rows === "number" ? t.rows : 0), 0);
  return { status: "applied", rows };
}
