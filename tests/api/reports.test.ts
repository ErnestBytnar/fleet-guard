import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listAlerts } from "@/lib/alerts/queries";
import { monthBounds } from "@/lib/time";
import { localExec, localStack } from "./local-stack";

// Przegląd F5–F6, D-2: PostgREST zwraca najwyżej 1000 wierszy (max_rows), więc eksport alertów za miesiąc musi
// stronicować, a przy przekroczeniu limitu zgłosić błąd zamiast po cichu obciąć plik.

const runId = randomUUID().slice(0, 8);
const domain = `f6-${runId}.test`;
const FABIA = "10000000-0000-4000-8000-000000000003";
const MONTH = "2025-01"; // poza danymi seeda
let admin: SupabaseClient;
let adminId = "";

beforeAll(async () => {
  const { apiUrl, publishableKey } = localStack();
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  admin = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await admin.auth.signUp({ email: `admin@${domain}`, password: `F6-${randomUUID()}` });
  if (error || !data.user) throw new Error("Rejestracja admina nie powiodła się");
  adminId = data.user.id;
  localExec(`
    insert into public.alerts (rule_code, vehicle_id, period, explanation, dedupe_key)
    select 'R-99', '${FABIA}', tstzrange(timestamptz '2025-01-10 10:00+01' + g * interval '1 minute',
                                         timestamptz '2025-01-10 10:01+01' + g * interval '1 minute', '[)'),
           'Alert testowy stronicowania.', 'T-${runId}-' || g
      from generate_series(1, 1100) g`);
});

afterAll(() => {
  localExec(`delete from public.alerts where dedupe_key like 'T-${runId}-%'`);
  if (adminId) localExec(`delete from auth.users where id = '${adminId}'`);
  localExec(`delete from public.invitations where email = 'admin@${domain}'`);
});

const list = (opts: Parameters<typeof listAlerts>[1]) => listAlerts(admin as unknown as Parameters<typeof listAlerts>[0], opts);

describe("eksport alertów: stronicowanie ponad max_rows", () => {
  const [from, to] = monthBounds(MONTH);

  it("pełny miesiąc: 1100 alertów, bez obcięcia do 1000", async () => {
    const rows = await list({ from, to, limit: 50_000, complete: true });
    expect(rows.filter((a) => a.ruleCode === "R-99")).toHaveLength(1100);
    expect(new Set(rows.map((a) => a.id)).size).toBe(rows.length);
  });

  it("eksport ponad limit: błąd zamiast niepełnego pliku", async () => {
    await expect(list({ from, to, limit: 1050, complete: true })).rejects.toThrow();
  });

  it("lista na ekranie: najnowsze do limitu", async () => {
    expect(await list({ from, to, limit: 500 })).toHaveLength(500);
  });
});
