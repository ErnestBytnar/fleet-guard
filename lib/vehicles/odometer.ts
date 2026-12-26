import "server-only";
import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import { tessieConfig } from "@/lib/tessie/config";

// Stan licznika przy wydaniu i zwrocie (F-1). Auto spalinowe: zawsze (baza, FG013). Tesla: gdy synchronizacja Tessie
// jest wyłączona (produkcja, D-035), bo wtedy km do raportu kosztów pochodzą tylko z licznika. To wygoda i jakość
// danych, nie granica bezpieczeństwa: baza dla Tesli licznika nie wymaga.

type Supabase = Awaited<ReturnType<typeof createClient>>;
export type VehicleKind = "ice" | "ev";

export const EV_ODOMETER_MESSAGE = "Podaj stan licznika. Bez synchronizacji z Tesli koszt przejazdu liczy się z licznika.";

export function odometerRequired(kind: VehicleKind): boolean {
  return kind === "ice" || tessieConfig() === null;
}

const Row = z.object({ vehicle: z.object({ kind: z.enum(["ice", "ev"]) }) });

// Komunikat, gdy brakuje licznika Tesli przy wyłączonym Tessie; null = można zapisywać. Rezerwacji nie widać
// (RLS, cudza) = null: o odmowie zdecyduje funkcja bazy.
export async function missingEvOdometer(supabase: Supabase, reservationId: string, km: number | null): Promise<string | null> {
  if (km !== null || tessieConfig() !== null) return null;
  const { data } = await supabase.from("reservations").select("vehicle:vehicles!inner(kind)").eq("id", reservationId).maybeSingle();
  const row = Row.safeParse(data);
  return row.success && row.data.vehicle.kind === "ev" ? EV_ODOMETER_MESSAGE : null;
}
