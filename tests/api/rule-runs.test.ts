import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localStack } from "./local-stack";

// Rejestr uruchomień reguł przez REST (D-059): zapis tylko kluczem secret przez record_rule_run, bez bezpośredniego
// INSERT; zalogowany (nawet admin) nie zapisuje; czyta tylko admin.

const runId = randomUUID().slice(0, 8);
const domain = `rr-${runId}.test`;
const ids: Record<string, string> = {};

async function signUp(name: string) {
  const { apiUrl, publishableKey } = localStack();
  const client = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: `${name}@${domain}`, password: `Rr-${randomUUID()}` });
  if (error || !data.user) throw new Error(`Rejestracja ${name} nie powiodła się`);
  ids[name] = data.user.id;
  return client;
}

let admin: Awaited<ReturnType<typeof signUp>>;
let jan: Awaited<ReturnType<typeof signUp>>;

beforeAll(async () => {
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  admin = await signUp("admin");
  jan = await signUp("jan");
});

afterAll(() => {
  for (const id of Object.values(ids)) localExec(`delete from auth.users where id = '${id}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

const run = { p_trigger: "button", p_started_at: new Date().toISOString(), p_evaluated: 1, p_inserted: 0, p_status: "ok", p_error_code: null };

describe("rejestr uruchomień reguł przez API", () => {
  it("klucz secret zapisuje przez funkcję, nie bezpośrednio", async () => {
    const { apiUrl, secretKey } = localStack();
    const secret = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await secret.rpc("record_rule_run", run)).error).toBeNull();
    expect((await secret.from("rule_runs").insert({ trigger: "button", status: "ok", started_at: new Date().toISOString() })).error?.code).toBe("42501");
  });

  it("zalogowany nie zapisuje; czyta tylko admin", async () => {
    expect((await admin.rpc("record_rule_run", run)).error).not.toBeNull();
    expect((await jan.rpc("record_rule_run", run)).error).not.toBeNull();
    expect(((await admin.from("rule_runs").select("id").limit(1)).data ?? []).length).toBe(1);
    expect((await jan.from("rule_runs").select("id")).data ?? []).toEqual([]);
  });
});
