import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { TessieError, type TessieClient } from "./client";
import { anchorOdometer, mapCharges, mapDrives, odometerFromState, type CompanyLocation, type MappedReading, type OdometerUnit } from "./map";

// Synchronizacja z Tessie (analiza §5, D-004, D-012): okno ostatnich WINDOW_DAYS dni (każde uruchomienie pokrywa
// poprzednie, więc pominięty dzień crona nie gubi danych) → przejazdy, ładowania i stan auta → mapowanie
// (allowlista) → kotwica licznika → zapis przez public.record_tessie_sync() (upsert po external_id, historia).
// Bez `server-only` i bez czytania zmiennych środowiskowych: zależności podaje lib/tessie/run.ts, a testy
// podstawiają atrapę i lokalną bazę.

// [Z] Okno: 120 dni, czyli horyzont reguł (bieżący miesiąc i trzy poprzednie, lib/rules/engine.ts). Upsert jest
// idempotentny, więc nakładanie okien kosztuje tylko zapytanie do Tessie, a przejazd poprawiony w Tessie po kilku
// tygodniach też trafi do bazy.
export const WINDOW_DAYS = 120;

export type SyncTrigger = { trigger: "cron" } | { trigger: "manual"; actorId: string };

export type SyncDeps = {
  client: TessieClient;
  // Klient z kluczem secret (lib/supabase/admin.ts); jedyne uprawnienie zapisu: EXECUTE na record_tessie_sync.
  db: SupabaseClient;
  vin: string;
  company: CompanyLocation | null;
  odometerUnit: OdometerUnit;
  now?: Date;
};

const SyncRun = z.object({
  id: z.guid(),
  status: z.enum(["ok", "failed"]),
  drives_new: z.number().int(),
  drives_existing: z.number().int(),
  charges_new: z.number().int(),
  charges_existing: z.number().int(),
  records_invalid: z.number().int(),
  odometer_km: z.number().nullable(),
  odometer_status: z.enum(["none", "recorded", "unchanged", "rejected"]),
  error_code: z.string().nullable(),
});
export type SyncRun = z.infer<typeof SyncRun>;

export type SyncResult = { ok: true; run: SyncRun } | { ok: false; code: string; run: SyncRun | null };

class BatchRejected extends Error {}

async function record(db: SupabaseClient, payload: Record<string, unknown>): Promise<SyncRun> {
  const { data, error } = await db.rpc("record_tessie_sync", { p_run: payload });
  // 22023: baza odrzuciła paczkę (dane spoza zakresu, external_id innego auta). Pozostałe błędy przechodzą dalej.
  if (error?.code === "22023") throw new BatchRejected();
  if (error) throw new Error(`record_tessie_sync: ${error.code ?? "?"}`);
  // numeric z bazy przychodzi jako liczba albo tekst (zależnie od precyzji).
  const row = data as Record<string, unknown>;
  return SyncRun.parse({ ...row, odometer_km: row.odometer_km == null ? null : Number(row.odometer_km) });
}

export async function syncTessie(deps: SyncDeps, trigger: SyncTrigger): Promise<SyncResult> {
  const now = deps.now ?? new Date();
  const from = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const base = {
    trigger: trigger.trigger,
    triggered_by: trigger.trigger === "manual" ? trigger.actorId : null,
    vin: deps.vin,
    window_from: from.toISOString(),
    window_to: now.toISOString(),
  };

  let drivesRaw: unknown[];
  let chargesRaw: unknown[];
  let reading: MappedReading | null = null;
  let odometer: ReturnType<typeof odometerFromState> | null = null;
  try {
    // Po kolei, nie równolegle: mniej szans na limit zapytań (429).
    drivesRaw = await deps.client.drives(deps.vin, from, now);
    chargesRaw = await deps.client.charges(deps.vin, from, now);
    odometer = odometerFromState(await deps.client.state(deps.vin), deps.odometerUnit);
    // Odczyt „z przyszłości” (zegar auta) odrzuciłby trigger; taki stan pomijamy, przejazdy zostają.
    if (odometer.at.getTime() <= now.getTime() + 60_000) {
      reading = { read_at: odometer.at.toISOString(), km: odometer.km };
    }
  } catch (error) {
    const code = error instanceof TessieError ? error.code : "unexpected";
    const run = await record(deps.db, { ...base, error_code: code, records_invalid: 0 });
    return { ok: false, code, run };
  }

  const drives = mapDrives(drivesRaw);
  const charges = mapCharges(chargesRaw, deps.company);
  const records_invalid = drives.invalid + charges.invalid;
  let run: SyncRun;
  try {
    run = await record(deps.db, {
      ...base,
      error_code: null,
      records_invalid,
      drives: anchorOdometer(drives.drives, odometer),
      charges: charges.charges,
      reading,
    });
  } catch (error) {
    if (!(error instanceof BatchRejected)) throw error;
    // Odrzucona paczka zostaje w historii (inaczej admin widziałby tylko ogólny błąd przy każdej synchronizacji).
    const failed = await record(deps.db, { ...base, error_code: "rejected_batch", records_invalid });
    return { ok: false, code: "rejected_batch", run: failed };
  }
  return run.status === "ok" ? { ok: true, run } : { ok: false, code: run.error_code ?? "failed", run };
}
