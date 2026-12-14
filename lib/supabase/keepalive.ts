import "server-only";
import { createAdminClient } from "./admin";

// Podtrzymanie darmowego projektu Supabase (usypia po 7 dniach bez aktywności): codzienny cron robi jedno lekkie
// zapytanie do bazy, także gdy synchronizacja z Tessie jest wyłączona (na produkcji TESSIE_MODE jest puste).
// Klucz secret: cron nie ma sesji użytkownika, a anon nie ma uprawnień do żadnej tabeli. Zapytanie czyta jeden
// identyfikator auta (kolumna z uprawnień service_role dla reguł), bez danych osobowych.
export async function pingDatabase(): Promise<boolean> {
  const admin = createAdminClient();
  if (!admin) return false;
  const { error } = await admin.from("vehicles").select("id").limit(1);
  if (error) console.warn("keepalive: zapytanie do bazy nie powiodło się", { code: error.code });
  return !error;
}
