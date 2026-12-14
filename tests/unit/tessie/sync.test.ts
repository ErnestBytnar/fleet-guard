import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { TessieClient } from "@/lib/tessie/client";
import { syncTessie } from "@/lib/tessie/sync";
import { TessieState } from "@/lib/tessie/schemas";

// Orkiestracja synchronizacji bez bazy: odrzucenie paczki przez bazę zostaje w historii (przegląd F7, L1).

const NOW = new Date("2026-12-01T12:00:00Z");
const runRow = (over: Record<string, unknown>) => ({
  id: "00000000-0000-4000-8000-000000000001", status: "ok", drives_new: 0, drives_existing: 0, charges_new: 0,
  charges_existing: 0, records_invalid: 0, odometer_km: null, odometer_status: "none", error_code: null, ...over,
});

const client: TessieClient = {
  drives: async () => [{ id: 1, started_at: 1_763_276_700, ended_at: 1_763_283_000, odometer_distance: 10 }],
  charges: async () => [],
  state: async () => ({ vehicle_state: { odometer: 100, timestamp: NOW.getTime() - 1000 } }),
};

function fakeDb(responses: { data?: unknown; error?: { code: string } }[]) {
  const payloads: Record<string, unknown>[] = [];
  const db = {
    rpc: async (_fn: string, args: { p_run: Record<string, unknown> }) => {
      payloads.push(args.p_run);
      const next = responses.shift()!;
      return { data: next.data ?? null, error: next.error ?? null };
    },
  } as unknown as SupabaseClient;
  return { db, payloads };
}

describe("syncTessie", () => {
  it("paczka odrzucona przez bazę (22023): drugi zapis jako nieudane uruchomienie rejected_batch", async () => {
    const { db, payloads } = fakeDb([{ error: { code: "22023" } }, { data: runRow({ status: "failed", error_code: "rejected_batch" }) }]);
    const result = await syncTessie({ client, db, vin: "5YJ3E7EA1PF000777", company: null, odometerUnit: "mi", now: NOW }, { trigger: "cron" });
    expect(result).toMatchObject({ ok: false, code: "rejected_batch" });
    expect(payloads).toHaveLength(2);
    expect(payloads[1]).toMatchObject({ error_code: "rejected_batch", trigger: "cron" });
    expect(payloads[1]).not.toHaveProperty("drives");
  });

  it("inny błąd bazy (np. brak połączenia) przechodzi dalej", async () => {
    const { db } = fakeDb([{ error: { code: "PGRST000" } }]);
    await expect(syncTessie({ client, db, vin: "5YJ3E7EA1PF000777", company: null, odometerUnit: "mi", now: NOW }, { trigger: "cron" })).rejects.toThrow();
  });
});

describe("schemat /state: limit licznika zgodny z bazą (≤ 9 999 999 km)", () => {
  it("6 213 711 mil przechodzi, więcej nie", () => {
    expect(TessieState.safeParse({ vehicle_state: { odometer: 6_213_711, timestamp: 1 } }).success).toBe(true);
    expect(TessieState.safeParse({ vehicle_state: { odometer: 6_213_712, timestamp: 1 } }).success).toBe(false);
  });
});
