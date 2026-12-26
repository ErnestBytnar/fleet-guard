import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localSql, localStack } from "./local-stack";

// Retencja przez REST (D-060): zapis (run_retention) tylko kluczem secret, i to tylko przy włączonej retencji;
// admin widzi podgląd i ustawienia, ale nie uruchamia zapisu; pracownik i anon nic. Test nie zmienia ustawień.

const runId = randomUUID().slice(0, 8);
const domain = `rt-${runId}.test`;
const ids: Record<string, string> = {};

async function signUp(name: string) {
  const { apiUrl, publishableKey } = localStack();
  const client = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: `${name}@${domain}`, password: `Rt-${randomUUID()}` });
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

describe("retencja przez API", () => {
  it("lokalnie wyłączona; klucz secret uruchamia, ale nic nie zmienia", async () => {
    expect(localSql<{ enabled: boolean }>("select enabled from public.retention_settings")[0]?.enabled).toBe(false);
    const { apiUrl, secretKey } = localStack();
    const secret = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await secret.rpc("run_retention");
    expect(error).toBeNull();
    expect(data).toEqual({ enabled: false });
    expect((await secret.from("retention_settings").update({ enabled: true }).eq("id", true)).error?.code).toBe("42501");
  });

  it("admin: podgląd i odczyt ustawień, bez uruchomienia zapisu i bez bezpośredniej zmiany", async () => {
    expect((await admin.rpc("retention_preview")).error).toBeNull();
    expect(((await admin.from("retention_settings").select("enabled")).data ?? []).length).toBe(1);
    expect((await admin.rpc("run_retention")).error).not.toBeNull();
    expect((await admin.from("retention_settings").update({ enabled: true }).eq("id", true)).error?.code).toBe("42501");
  });

  it("pracownik i anon: nic", async () => {
    expect((await jan.rpc("retention_preview")).error?.code).toBe("42501");
    expect((await jan.rpc("set_retention", { p_enabled: true, p_months: 13, p_comment: "Pracownik włącza retencję." })).error?.code).toBe("42501");
    expect((await jan.from("retention_settings").select("enabled")).data ?? []).toEqual([]);
    const { apiUrl, publishableKey } = localStack();
    const anon = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await anon.rpc("retention_preview")).error).not.toBeNull();
    expect((await anon.rpc("run_retention")).error).not.toBeNull();
  });
});
