import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localSql, localStack } from "./local-stack";

// Wyjaśnienia pracowników przez REST/RPC (D-054): pracownik widzi tylko swoje alerty przez my_alerts() (bez dowodów,
// opisu i nazwisk innych osób), nie czyta tabel alertów ani cudzych wyjaśnień, nie pisze w cudzym imieniu, nie oznacza
// przeczytania; księgowość nie czyta wyjaśnień.

const runId = randomUUID().slice(0, 8);
const domain = `ex-${runId}.test`;
const FABIA = "10000000-0000-4000-8000-000000000003";
const ids: Record<string, string> = {};
const clients: Record<string, SupabaseClient> = {};
const alertA = randomUUID();
const alertB = randomUUID();

async function signUp(name: string) {
  const { apiUrl, publishableKey } = localStack();
  const client = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: `${name}@${domain}`, password: `Ex-${randomUUID()}` });
  if (error || !data.user) throw new Error(`Rejestracja ${name} nie powiodła się`);
  ids[name] = data.user.id;
  clients[name] = client;
}

beforeAll(async () => {
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  for (const name of ["admin", "ksiegowa", "jan", "ewa", "piotr"]) await signUp(name);
  localExec(`update public.user_roles set role = 'accounting' where user_id = '${ids.ksiegowa}'`);
  localExec(`update public.profiles set display_name = 'Piotr Tajny ${runId}' where id = '${ids.piotr}'`);
  localExec(`
    insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
      ('${alertA}', 'R-02', '${FABIA}', '[2025-02-07 10:15+01, 2025-02-07 10:16+01)', 'Opis z danymi: Piotr Tajny ${runId}.', '{"transaction_ids": ["t-${runId}"]}', 'EX-${runId}-a'),
      ('${alertB}', 'R-04', '${FABIA}', '[2025-02-08 10:15+01, 2025-02-09 10:16+01)', 'Luka.', '{}', 'EX-${runId}-b')`);
  localExec(`
    insert into public.alert_people (alert_id, user_id, basis) values
      ('${alertA}', '${ids.jan}', 'rezerwacja przed transakcją'), ('${alertA}', '${ids.piotr}', 'rezerwacja po transakcji'),
      ('${alertB}', '${ids.ewa}', 'zwrot przed luką')`);
});

afterAll(() => {
  localExec(`delete from public.alert_explanations where alert_id in ('${alertA}', '${alertB}')`);
  localExec(`delete from public.alert_people where alert_id in ('${alertA}', '${alertB}')`);
  localExec(`delete from public.alerts where id in ('${alertA}', '${alertB}')`);
  for (const id of Object.values(ids)) localExec(`delete from auth.users where id = '${id}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

describe("wyjaśnienia pracowników przez API", () => {
  it("pracownik: tabele alertów niedostępne, my_alerts tylko swoje i bez danych innych osób", async () => {
    const jan = clients.jan!;
    expect((await jan.from("alerts").select("id, evidence, explanation")).data ?? []).toEqual([]);
    expect((await jan.from("alert_people").select("user_id")).data ?? []).toEqual([]);
    const mine = await jan.rpc("my_alerts");
    expect(mine.error).toBeNull();
    const rows = (mine.data ?? []) as Record<string, unknown>[];
    expect(rows.map((r) => r.alert_id)).toEqual([alertA]);
    expect(rows[0]!.others_count).toBe(1);
    const raw = JSON.stringify(rows);
    expect(raw).not.toContain("Piotr");
    expect(raw).not.toContain(ids.piotr);
    expect(raw).not.toContain(`t-${runId}`);
    expect(Object.keys(rows[0]!).sort()).toEqual(
      ["alert_id", "basis", "body", "body_updated_at", "created_at", "others_count", "period", "rule_code", "status", "vehicle_name", "vehicle_plate"].sort(),
    );
    const others = await jan.from("profiles").select("id, display_name").eq("id", ids.piotr!);
    expect(others.data ?? []).toEqual([]);
  });

  it("pracownik pisze tylko swoje wyjaśnienie do swojego alertu", async () => {
    const jan = clients.jan!;
    expect((await jan.from("alert_explanations").insert({ alert_id: alertA, body: "Tankowałem na prośbę kierownika." })).error).toBeNull();
    expect((await jan.from("alert_explanations").insert({ alert_id: alertB, body: "Cudzy alert." })).error?.code).toBe("42501");
    expect((await jan.from("alert_explanations").insert({ alert_id: alertA, user_id: ids.ewa, body: "Za Ewę." })).error?.code).toBe("42501");
    expect((await jan.from("alert_explanations").update({ seen_at: new Date().toISOString() }).eq("alert_id", alertA)).error?.code).toBe("42501");
    expect((await jan.rpc("mark_alert_explanations_seen", { p_alert_id: alertA })).error?.code).toBe("42501");
    expect((await jan.rpc("close_alert", { p_alert_id: alertA, p_comment: "Zamykam sam sobie.", p_ack_explanations: true })).error?.code).toBe("42501");
  });

  it("inny pracownik i księgowość nie czytają wyjaśnienia; admin tak, zamknięcie wymaga potwierdzenia", async () => {
    expect((await clients.ewa!.from("alert_explanations").select("body")).data ?? []).toEqual([]);
    expect((await clients.ksiegowa!.from("alert_explanations").select("body")).data ?? []).toEqual([]);
    const admin = clients.admin!;
    expect((await admin.from("alert_explanations").select("body").eq("alert_id", alertA)).data).toEqual([{ body: "Tankowałem na prośbę kierownika." }]);
    expect((await admin.rpc("close_alert", { p_alert_id: alertA, p_comment: "Wyjaśnione z kierowcą." })).error?.code).toBe("FG033");
    expect((await admin.rpc("close_alert", { p_alert_id: alertA, p_comment: "Wyjaśnione z kierowcą.", p_ack_explanations: true })).error).toBeNull();
    const [row] = localSql<{ seen: boolean }>(`select seen_by = '${ids.admin}' as seen from public.alert_explanations where alert_id = '${alertA}'`);
    expect(row?.seen).toBe(true);
    expect((await clients.jan!.from("alert_explanations").update({ body: "Po zamknięciu." }).eq("alert_id", alertA).select("id")).data ?? []).toEqual([]);
  });

  it("bez logowania: my_alerts niedostępne", async () => {
    const { apiUrl, publishableKey } = localStack();
    const anon = createClient(apiUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await anon.rpc("my_alerts")).error).not.toBeNull();
  });
});
