import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseEnv } from "./env";

// Jedyny klient z kluczem secret (rola service_role, omija RLS). .claude/rules/app.md: każde użycie ma komentarz,
// dlaczego sesja użytkownika nie wystarcza. Uprawnienia service_role w bazie są wąskie (migracja F6): SELECT tylko
// na kolumny potrzebne regułom i EXECUTE tylko na public.record_alerts(); meta-test pilnuje listy funkcji.
//
// Brak klucza (np. środowisko podglądu bez sekretu): null, a wywołujący pomija uruchomienie reguł z komunikatem,
// zamiast rzucać błąd z nazwą zmiennej do użytkownika.
export function createAdminClient(): SupabaseClient | null {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) return null;
  const { url } = supabaseEnv();
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
