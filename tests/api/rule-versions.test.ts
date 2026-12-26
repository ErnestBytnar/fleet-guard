import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localStack } from "./local-stack";

// Wersje progów reguł przez REST/RPC (D-051, D-052): próby obejścia z sesji pracownika, księgowości, admina i bez
// logowania. Udany zapis wersji jest w pgTAP (rule_versions_d052): wersje są niezmienne, więc test API niczego nie
// zapisuje (inaczej nie dałoby się usunąć konta testowego, autora wersji).

const runId = randomUUID().slice(0, 8);
const domain = `rv-${runId}.test`;
const users: string[] = [];
let admin: SupabaseClient;
let accounting: SupabaseClient;
let employee: SupabaseClient;
let anon: SupabaseClient;

async function signUp(email: string): Promise<SupabaseClient> {
  const { apiUrl, publishableKey } = localStack();
  const client = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email, password: `Rv-${randomUUID()}` });
  if (error || !data.user) throw new Error(`Rejestracja ${email} nie powiodła się`);
  users.push(data.user.id);
  return client;
}

beforeAll(async () => {
  const { apiUrl, publishableKey } = localStack();
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  admin = await signUp(`admin@${domain}`);
  accounting = await signUp(`ksiegowa@${domain}`);
  employee = await signUp(`jan@${domain}`);
  localExec(`update public.user_roles set role = 'accounting' where user_id = '${users[1]}'`);
  anon = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
});

afterAll(() => {
  for (const id of users) localExec(`delete from auth.users where id = '${id}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

const save = (client: SupabaseClient, params: Record<string, unknown> = { gap_tolerance_km: 7 }) =>
  client.rpc("save_rule_version", { p_rule_code: "R-04", p_params: params, p_comment: "Próba obejścia przez API." });

describe("wersje reguł przez API", () => {
  it("pracownik nie widzi wersji i nie zapisuje nowej", async () => {
    const read = await employee.from("rule_versions").select("rule_code, params");
    expect(read.error).toBeNull();
    expect(read.data).toEqual([]);
    expect((await save(employee)).error?.code).toBe("42501");
    expect((await employee.from("alerts").select("rule_version, rule_params")).data ?? []).toEqual([]);
  });

  it("księgowość czyta wersje, ale nie zapisuje", async () => {
    const read = await accounting.from("rule_versions").select("rule_code").eq("version", 1);
    expect(read.data).toHaveLength(10);
    expect((await save(accounting)).error?.code).toBe("42501");
    const insert = await accounting.from("rule_versions").insert({ rule_code: "R-04", version: 99, params: {}, comment: "Wprost do tabeli." });
    expect(insert.error?.code).toBe("42501");
  });

  it("admin nie omija funkcji: bez INSERT, UPDATE i DELETE wprost; progi spoza reguły odrzucone", async () => {
    const insert = await admin.from("rule_versions").insert({ rule_code: "R-04", version: 99, params: { gap_tolerance_km: 1 }, comment: "Wprost do tabeli." });
    expect(insert.error?.code).toBe("42501");
    const update = await admin.from("rule_versions").update({ params: { gap_tolerance_km: 1 } }).eq("rule_code", "R-04");
    expect(update.error?.code).toBe("42501");
    const del = await admin.from("rule_versions").delete().eq("rule_code", "R-04");
    expect(del.error?.code).toBe("42501");
    expect((await save(admin, { gap_tolerance_km: 7, ukryty: 1 })).error?.code).toBe("22023");
    expect((await save(admin, { gap_tolerance_km: "7" })).error?.code).toBe("22023");
  });

  it("bez logowania: brak dostępu", async () => {
    expect((await save(anon)).error).not.toBeNull();
    expect((await anon.from("rule_versions").select("rule_code")).data ?? []).toEqual([]);
  });
});
