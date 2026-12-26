import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localSql, localStack } from "./local-stack";

// Storage: prywatny bucket vehicle-photos (D-044; F-6, T-1 przeglądu). pgTAP sprawdza tylko INSERT i bez schematu
// storage się pomija, więc tu przez prawdziwe API Storage: pracownik czyta (podpisany URL), ale nie wgrywa, nie
// nadpisuje i nie usuwa; bez sesji brak odczytu i podpisanych adresów.

const runId = randomUUID().slice(0, 8);
const domain = `st-${runId}.test`;
const BUCKET = "vehicle-photos";
const FABIA = "10000000-0000-4000-8000-000000000003";
const objectPath = `${FABIA}/${randomUUID()}.png`;
// Najmniejszy poprawny PNG 1×1.
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360f8cf000000020001e221bc330000000049454e44ae426082",
  "hex",
);

type Account = { id: string; client: SupabaseClient };
let stack: ReturnType<typeof localStack>;
let admin: Account;
let jan: Account;

function client(): SupabaseClient {
  return createClient(stack.apiUrl, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signUp(local: string): Promise<Account> {
  const c = client();
  const { data, error } = await c.auth.signUp({ email: `${local}@${domain}`, password: `ST-${randomUUID()}` });
  if (error || !data.user || !data.session) throw new Error(`Rejestracja ${local} nie powiodła się: ${error?.message}`);
  return { id: data.user.id, client: c };
}

const exists = () => localSql<{ n: number }>(`select count(*)::int as n from storage.objects where bucket_id = '${BUCKET}' and name = '${objectPath}'`)[0]?.n === 1;

beforeAll(async () => {
  stack = localStack();
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  admin = await signUp("admin");
  jan = await signUp("jan");
  const up = await admin.client.storage.from(BUCKET).upload(objectPath, PNG, { contentType: "image/png" });
  if (up.error) throw new Error(`Wgranie przez admina nie powiodło się: ${up.error.message}`);
});

afterAll(async () => {
  // Storage nie pozwala kasować wierszy storage.objects SQL-em: sprzątanie przez API (admin), gdyby test przerwał.
  if (admin) await admin.client.storage.from(BUCKET).remove([objectPath]);
  for (const a of [admin, jan]) if (a) localExec(`delete from auth.users where id = '${a.id}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

describe("Storage: zdjęcia aut", () => {
  it("pracownik dostaje podpisany URL (odczyt dla aktywnych członków)", async () => {
    const signed = await jan.client.storage.from(BUCKET).createSignedUrl(objectPath, 60);
    expect(signed.error).toBeNull();
    expect(signed.data?.signedUrl).toContain("/object/sign/");
  });

  it("pracownik nie wgrywa nowego zdjęcia", async () => {
    const up = await jan.client.storage.from(BUCKET).upload(`${FABIA}/${randomUUID()}.png`, PNG, { contentType: "image/png" });
    expect(up.error).not.toBeNull();
  });

  it("pracownik nie nadpisuje zdjęcia (update i upsert)", async () => {
    const before = localSql<{ v: string }>(`select coalesce(version, updated_at::text) as v from storage.objects where bucket_id = '${BUCKET}' and name = '${objectPath}'`)[0]?.v;
    const update = await jan.client.storage.from(BUCKET).update(objectPath, PNG, { contentType: "image/png" });
    expect(update.error).not.toBeNull();
    const upsert = await jan.client.storage.from(BUCKET).upload(objectPath, PNG, { contentType: "image/png", upsert: true });
    expect(upsert.error).not.toBeNull();
    const after = localSql<{ v: string }>(`select coalesce(version, updated_at::text) as v from storage.objects where bucket_id = '${BUCKET}' and name = '${objectPath}'`)[0]?.v;
    expect(after).toBe(before);
  });

  it("pracownik nie usuwa zdjęcia (RLS: usunięcie niczego nie dotyka)", async () => {
    const removed = await jan.client.storage.from(BUCKET).remove([objectPath]);
    expect(removed.data ?? []).toHaveLength(0);
    expect(exists()).toBe(true);
  });

  it("bez sesji: brak pobrania i podpisanego adresu", async () => {
    const anon = client();
    expect((await anon.storage.from(BUCKET).createSignedUrl(objectPath, 60)).error).not.toBeNull();
    expect((await anon.storage.from(BUCKET).download(objectPath)).error).not.toBeNull();
    const publicUrl = anon.storage.from(BUCKET).getPublicUrl(objectPath).data.publicUrl;
    expect((await fetch(publicUrl)).status).toBeGreaterThanOrEqual(400);
  });

  it("admin usuwa zdjęcie", async () => {
    const removed = await admin.client.storage.from(BUCKET).remove([objectPath]);
    expect(removed.error).toBeNull();
    expect(exists()).toBe(false);
  });
});
