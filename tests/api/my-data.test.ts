import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localStack } from "./local-stack";

// „Moje dane” przez RPC (D-056): eksport osoby A nie zawiera identyfikatorów ani danych osoby B, nawet gdy B
// założyła rezerwację A i wpisała jej zwrot; nie ma parametru osoby; limit 3 na godzinę; bez logowania odmowa.

const runId = randomUUID().slice(0, 8);
const domain = `md-${runId}.test`;
const FABIA = "10000000-0000-4000-8000-000000000003";
const ids: Record<string, string> = {};
const clients: Record<string, SupabaseClient> = {};
const resA = randomUUID();
const resB = randomUUID();
const usageA = randomUUID();

async function signUp(name: string) {
  const { apiUrl, publishableKey } = localStack();
  const client = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: `${name}@${domain}`, password: `Md-${randomUUID()}` });
  if (error || !data.user) throw new Error(`Rejestracja ${name} nie powiodła się`);
  ids[name] = data.user.id;
  clients[name] = client;
}

beforeAll(async () => {
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('bea@${domain}', 'admin', true, now() + interval '1 hour')`);
  for (const name of ["bea", "adam"]) await signUp(name);
  localExec(`update public.profiles set display_name = 'Beata Ukryta ${runId}' where id = '${ids.bea}'`);
  localExec(`insert into public.reservations (id, vehicle_id, user_id, period, purpose, created_by) values
    ('${resA}', '${FABIA}', '${ids.adam}', '[2024-03-04 08:00+01, 2024-03-04 12:00+01)', 'Cel Adama ${runId}', '${ids.bea}'),
    ('${resB}', '${FABIA}', '${ids.bea}', '[2024-03-05 08:00+01, 2024-03-05 12:00+01)', 'Cel Beaty ${runId}', '${ids.bea}')`);
  localExec(`insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by, admin_check_in_reason) values
    ('${usageA}', '${resA}', '2024-03-04 08:05+01', '${ids.adam}', '2024-03-04 11:55+01', '${ids.bea}', 'Zwrot kluczyków na recepcji.')`);
});

afterAll(() => {
  localExec(`delete from public.vehicle_usages where id = '${usageA}'`);
  localExec(`delete from public.reservations where id in ('${resA}', '${resB}')`);
  localExec(`delete from public.data_exports where user_id in ('${ids.adam}', '${ids.bea}')`);
  for (const id of Object.values(ids)) localExec(`delete from auth.users where id = '${id}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

describe("Moje dane przez API", () => {
  it("eksport A bez identyfikatorów i danych B (B założyła rezerwację A i wpisała zwrot)", async () => {
    const { data, error } = await clients.adam!.rpc("export_my_data", { p_format: "json" });
    expect(error).toBeNull();
    const raw = JSON.stringify(data);
    expect(raw).toContain(`Cel Adama ${runId}`);
    expect(raw).toContain("inna osoba");
    for (const secret of [ids.bea!, `bea@${domain}`, `Beata Ukryta ${runId}`, `Cel Beaty ${runId}`, resB]) expect(raw).not.toContain(secret);
  });

  it("nie ma parametru osoby: dodatkowy argument odrzucony", async () => {
    const { error } = await clients.adam!.rpc("export_my_data", { p_format: "json", p_user_id: ids.bea });
    expect(error).not.toBeNull();
  });

  it("limit 3 na godzinę (FG034)", async () => {
    expect((await clients.adam!.rpc("export_my_data", { p_format: "csv" })).error).toBeNull();
    expect((await clients.adam!.rpc("export_my_data", { p_format: "json" })).error).toBeNull();
    expect((await clients.adam!.rpc("export_my_data", { p_format: "json" })).error?.code).toBe("FG034");
    const own = await clients.adam!.from("data_exports").select("user_id");
    expect((own.data ?? []).every((r) => r.user_id === ids.adam)).toBe(true);
    expect((await clients.adam!.from("data_exports").insert({ user_id: ids.adam, format: "json" })).error?.code).toBe("42501");
  });

  it("bez logowania i z kluczem secret: odmowa", async () => {
    const { apiUrl, publishableKey, secretKey } = localStack();
    const anon = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await anon.rpc("export_my_data", { p_format: "json" })).error).not.toBeNull();
    const secret = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await secret.rpc("export_my_data", { p_format: "json" })).error).not.toBeNull();
    expect((await secret.from("data_exports").select("id")).error?.code).toBe("42501");
  });
});
