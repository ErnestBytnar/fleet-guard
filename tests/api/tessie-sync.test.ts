import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadFacts } from "@/lib/rules/facts";
import { toRpcPayload } from "@/lib/rules/record";
import { evaluate } from "@/lib/rules/registry";
import { createTessieClient } from "@/lib/tessie/client";
import { handleMockTessie } from "@/lib/tessie/mock-api";
import { MOCK_COMPANY_LOCATION, MOCK_VIN } from "@/lib/tessie/mock-data";
import { syncTessie } from "@/lib/tessie/sync";
import { monthBounds } from "@/lib/time";
import { TASK_INPUT } from "../golden/task-data";
import { localExec, localSql, localStack } from "./local-stack";

// Synchronizacja Tessie (F7) na prawdziwej lokalnej bazie z seedem: klient HTTP → atrapa (kształt prawdziwego API)
// → mapowanie → public.record_tessie_sync() kluczem secret. Atrapa ma dane zadania z identyfikatorami seeda, więc:
// - wszystkie przejazdy i ładowania są rozpoznane jako już zapisane (upsert po external_id, bez duplikatów);
// - licznik zakotwiczony z /state (mile → km) daje dokładnie liczniki z seeda;
// - reguły po synchronizacji dają te same alerty co test golden.
// Wymaga `pnpm supabase start` i bazy po `pnpm supabase db reset`.

// Stała chwila z przeszłości: odczyt licznika z /state ma tę datę, a trigger F4 odrzuca odczyty z przyszłości.
const NOW = new Date("2026-12-01T12:00:00Z");
const november = monthBounds("2026-11")[0];

let admin: SupabaseClient;

// fetch kierowany do atrapy bez serwera Next (ten sam handler co app/api/mock/tessie/[vin]/[resource]).
const mockFetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
  const request = new Request(String(input), init);
  const [, vin, resource] = new URL(request.url).pathname.match(/\/mock\/tessie\/([^/]+)\/([^/]+)$/) ?? [];
  return handleMockTessie(request, vin ?? "", resource ?? "", NOW);
}) as typeof fetch;

const client = () => createTessieClient({ baseUrl: "http://mock.invalid/mock/tessie", token: "mock", fetch: mockFetch });

type DriveRow = { external_id: string; started_at: string; ended_at: string; distance_km: number; odometer_start_km: number; odometer_end_km: number; reservation_id: string | null };
const drivesSnapshot = () =>
  localSql<DriveRow>(
    "select external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km, reservation_id from public.tesla_drives order by external_id",
  );
const chargesSnapshot = () =>
  localSql("select external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id from public.tesla_charges order by external_id");

beforeAll(() => {
  const { apiUrl, secretKey } = localStack();
  // Klucz secret: tak samo jak lib/tessie/run.ts (zapis danych Tesli tylko przez record_tessie_sync, service_role).
  admin = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  localExec("delete from public.sync_runs");
  localExec("delete from public.odometer_readings where source = 'tesla_api' and usage_id is null");
});

afterAll(() => {
  // Lokalna baza wraca do stanu z seeda (inne testy API liczą na dane zadania).
  localExec("delete from public.sync_runs");
  localExec("delete from public.odometer_readings where source = 'tesla_api' and usage_id is null");
});

describe("synchronizacja atrapy Tessie z bazą z seedem", () => {
  it("dane z seeda rozpoznane po external_id: zero nowych, liczniki i przypisania bez zmian", async () => {
    const drivesBefore = drivesSnapshot();
    const chargesBefore = chargesSnapshot();
    expect(drivesBefore).toHaveLength(8);

    const result = await syncTessie({ client: client(), db: admin, vin: MOCK_VIN, company: MOCK_COMPANY_LOCATION, odometerUnit: "mi", now: NOW }, { trigger: "cron" });
    expect(result.ok).toBe(true);
    expect(result.run).toMatchObject({
      status: "ok", drives_new: 0, drives_existing: 8, charges_new: 0, charges_existing: 2,
      records_invalid: 0, odometer_km: 13118, odometer_status: "recorded", error_code: null,
    });
    expect(drivesSnapshot()).toEqual(drivesBefore);
    expect(chargesSnapshot()).toEqual(chargesBefore);
  });

  it("druga synchronizacja: bez duplikatów i bez nowego odczytu licznika", async () => {
    const result = await syncTessie({ client: client(), db: admin, vin: MOCK_VIN, company: MOCK_COMPANY_LOCATION, odometerUnit: "mi", now: NOW }, { trigger: "cron" });
    expect(result.run).toMatchObject({ drives_new: 0, charges_new: 0, odometer_status: "unchanged" });
    const [counts] = localSql<{ drives: number; charges: number; readings: number; runs: number }>(
      "select (select count(*)::int from public.tesla_drives) as drives, (select count(*)::int from public.tesla_charges) as charges, " +
        "(select count(*)::int from public.odometer_readings where source = 'tesla_api') as readings, (select count(*)::int from public.sync_runs) as runs",
    );
    expect(counts).toEqual({ drives: 8, charges: 2, readings: 1, runs: 2 });
  });

  it("po synchronizacji reguły dają te same alerty co test golden", async () => {
    const fromDb = toRpcPayload(evaluate(await loadFacts(admin, november, NOW)));
    const fromTask = toRpcPayload(evaluate({ ...TASK_INPUT, asOf: NOW }));
    expect(fromDb.map((a) => a.dedupe_key)).toEqual(fromTask.map((a) => a.dedupe_key));
  });

  it("błąd Tessie (401): nieudane uruchomienie w historii z krótkim kodem, dane bez zmian", async () => {
    const denied = createTessieClient({ baseUrl: "http://mock.invalid/mock/tessie", token: "mock", fetch: (async () => new Response(null, { status: 401 })) as typeof fetch });
    const result = await syncTessie({ client: denied, db: admin, vin: MOCK_VIN, company: null, odometerUnit: "mi", now: NOW }, { trigger: "cron" });
    expect(result).toMatchObject({ ok: false, code: "unauthorized" });
    const [last] = localSql<{ status: string; error_code: string }>("select status, error_code from public.sync_runs order by run_at desc, id limit 1");
    expect(last).toEqual({ status: "failed", error_code: "unauthorized" });
    expect(drivesSnapshot()).toHaveLength(8);
  });

  it("nieznany VIN: nieudane uruchomienie unknown_vin", async () => {
    const result = await syncTessie({ client: client(), db: admin, vin: "5YJ3E7EA1PF000999", company: null, odometerUnit: "mi", now: NOW }, { trigger: "cron" });
    // Atrapa nie zna tego VIN-u (404), więc błąd pojawia się już przy pobieraniu.
    expect(result).toMatchObject({ ok: false, code: "not_found" });
  });

  it("klucz publishable i sesja bez roli serwisowej nie wywołają zapisu", async () => {
    const { apiUrl, publishableKey } = localStack();
    const anon = createClient(apiUrl, publishableKey, { auth: { persistSession: false } });
    const { error } = await anon.rpc("record_tessie_sync", { p_run: {} });
    expect(error?.code).toBe("42501");
    const runs = await anon.from("sync_runs").select("id");
    expect(runs.error?.code ?? (runs.data?.length === 0 ? "empty" : "visible")).not.toBe("visible");
  });
});
