import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localStack } from "./local-stack";

// Teczki spraw przez REST (D-055): tylko admin. Pracownik, księgowość i klucz secret nie czytają i nie zapisują;
// admin nie podaje autora, numeru eksportu ani nie zmienia zapisanego skrótu.

const runId = randomUUID().slice(0, 8);
const domain = `cs-${runId}.test`;
const ids: Record<string, string> = {};
const clients: Record<string, SupabaseClient> = {};
const caseId = randomUUID();

async function signUp(name: string) {
  const { apiUrl, publishableKey } = localStack();
  const client = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: `${name}@${domain}`, password: `Cs-${randomUUID()}` });
  if (error || !data.user) throw new Error(`Rejestracja ${name} nie powiodła się`);
  ids[name] = data.user.id;
  clients[name] = client;
}

beforeAll(async () => {
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  for (const name of ["admin", "ksiegowa", "jan"]) await signUp(name);
  localExec(`update public.user_roles set role = 'accounting' where user_id = '${ids.ksiegowa}'`);
});

afterAll(() => {
  localExec(`delete from public.case_exports where case_id = '${caseId}'`);
  localExec(`delete from public.case_notes where case_id = '${caseId}'`);
  localExec(`delete from public.case_alerts where case_id = '${caseId}'`);
  localExec(`delete from public.cases where id = '${caseId}'`);
  for (const id of Object.values(ids)) localExec(`delete from auth.users where id = '${id}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

describe("teczki spraw przez API", () => {
  it("admin zakłada sprawę i notatkę; autora nie podaje", async () => {
    const admin = clients.admin!;
    expect((await admin.from("cases").insert({ id: caseId, title: `Sprawa ${runId}` })).error).toBeNull();
    expect((await admin.from("cases").insert({ title: "Cudzy autor", created_by: ids.jan })).error?.code).toBe("42501");
    expect((await admin.from("case_notes").insert({ case_id: caseId, body: "Notatka admina." })).error).toBeNull();
  });

  it("pracownik i księgowość: nic nie czytają i nic nie zapisują", async () => {
    for (const who of ["jan", "ksiegowa"]) {
      const c = clients[who]!;
      for (const table of ["cases", "case_alerts", "case_notes", "case_exports"]) {
        expect((await c.from(table).select("*")).data ?? []).toEqual([]);
      }
      expect((await c.from("cases").insert({ title: `Sprawa ${who}` })).error?.code).toBe("42501");
      expect((await c.from("case_notes").insert({ case_id: caseId, body: "Wtrącam się." })).error?.code).toBe("42501");
      expect((await c.from("case_exports").insert({ case_id: caseId })).error?.code).toBe("42501");
    }
  });

  it("klucz secret bez dostępu do spraw", async () => {
    const { apiUrl, secretKey } = localStack();
    const secret = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await secret.from("cases").select("id")).error?.code).toBe("42501");
    expect((await secret.from("case_exports").insert({ case_id: caseId })).error?.code).toBe("42501");
  });

  it("eksport: numer z bazy, skrót raz, bez usuwania", async () => {
    const admin = clients.admin!;
    expect((await admin.from("case_exports").insert({ case_id: caseId, export_no: 1 })).error).not.toBeNull();
    const started = await admin.from("case_exports").insert({ case_id: caseId }).select("id, export_no").single();
    expect(started.error).toBeNull();
    const sha = randomUUID().replaceAll("-", "").padEnd(64, "0");
    // D-061 (S-1): skrót zapisuje tylko serwer (complete_case_export, klucz secret), nie sesja admina.
    expect((await admin.from("case_exports").update({ sha256: sha, pages: 2 }).eq("id", started.data!.id)).error?.code).toBe("42501");
    expect((await admin.rpc("complete_case_export", { p_export_id: started.data!.id, p_generated_by: ids.admin, p_sha256: sha, p_pages: 2 })).error).not.toBeNull();
    const { apiUrl, secretKey } = localStack();
    const secret = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await secret.rpc("complete_case_export", { p_export_id: started.data!.id, p_generated_by: ids.admin, p_sha256: sha, p_pages: 2 })).error).toBeNull();
    expect((await secret.rpc("complete_case_export", { p_export_id: started.data!.id, p_generated_by: ids.admin, p_sha256: "0".repeat(64), p_pages: 2 })).error?.code).toBe("42501");
    expect((await admin.from("case_exports").delete().eq("id", started.data!.id)).error?.code).toBe("42501");
  });
});
