import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localSql, localStack, type LocalStack } from "./local-stack";

// Testy uprawnień przez API Supabase (wymaganie 10, D-009): klucz publishable i prawdziwy JWT, czyli dokładnie to,
// czego użyje atakujący z kontem w aplikacji. Trzy obowiązkowe ataki: odczyt cudzych danych, zmiana własnej roli,
// edycja dziennika zmian. Do tego księgowość „tylko odczyt”, wyłączone konto (Z-17), zmiana e-maila (W2)
// i zaproszenia (D2). Dane przygotowuje właściciel bazy (SQL), bo ścieżki wydania, importu i synchronizacji
// dochodzą w F4–F7.

const runId = randomUUID().slice(0, 8);
const domain = `f3-${runId}.test`;
const plate = `TST ${runId.slice(0, 5).toUpperCase()}`;
const evPlate = `TSE ${runId.slice(0, 5).toUpperCase()}`;
const email = (local: string) => `${local}@${domain}`;
const vipEmail = `vip-${runId}@zaproszeni.test`;

type Account = { id: string; client: SupabaseClient };

let stack: LocalStack;
let verifiedLocal = false;
let admin: Account;
let jan: Account;
let ewa: Account;
let accounting: Account;
const ids = { vehicle: randomUUID(), ev: randomUUID(), janRes: randomUUID(), ewaRes: randomUUID(), janUsage: randomUUID(), ewaUsage: randomUUID(), alert: randomUUID() };

function anonClient(key = stack.publishableKey): SupabaseClient {
  return createClient(stack.apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signUp(address: string): Promise<Account> {
  const client = anonClient();
  const { data, error } = await client.auth.signUp({ email: address, password: `F3-${randomUUID()}` });
  if (error || !data.user || !data.session) throw new Error(`Rejestracja ${address} nie powiodła się: ${error?.message}`);
  return { id: data.user.id, client };
}

function roleOf(userId: string): string | undefined {
  return localSql<{ role: string }>(`select role::text from public.user_roles where user_id = '${userId}'`)[0]?.role;
}

beforeAll(async () => {
  stack = localStack();
  const [settings] = localSql<{ allow_email_signup: boolean }>("select allow_email_signup from private.auth_settings");
  verifiedLocal = true;
  if (settings?.allow_email_signup !== true) {
    throw new Error("Lokalna flaga allow_email_signup jest wyłączona; uruchom `pnpm supabase db reset` (seed).");
  }

  // Konta: admin z zaproszenia startowego, dwoje pracowników z domeny, księgowa z zaproszenia admina (D2).
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(
    `insert into public.invitations (email, role, bootstrap, expires_at) values ('${email("admin")}', 'admin', true, now() + interval '1 hour')`,
  );
  admin = await signUp(email("admin"));
  jan = await signUp(email("jan"));
  ewa = await signUp(email("ewa"));
  const invite = await admin.client.rpc("admin_invite", { p_email: email("ksiegowa"), p_role: "accounting", p_valid_days: 1 });
  expect(invite.error).toBeNull();
  accounting = await signUp(email("ksiegowa"));

  localExec(`
    insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km)
    values ('${ids.vehicle}', '${plate}', 'Auto testowe', 'ice', 50, 6.5)`);
  localExec(`insert into public.vehicles (id, plate, name, kind) values ('${ids.ev}', '${evPlate}', 'Elektryk testowy', 'ev')`);
  localExec(`
    insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
      ('${ids.janRes}', '${ids.vehicle}', '${jan.id}', tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '4 hours', '[)'), 'Klient', 'returned'),
      ('${ids.ewaRes}', '${ids.vehicle}', '${ewa.id}', tstzrange(now() + interval '1 day', now() + interval '1 day 4 hours', '[)'), 'Urząd', 'booked')`);
  localExec(`
    insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by) values
      ('${ids.janUsage}', '${ids.janRes}', now() - interval '3 days', '${jan.id}')`);
  localExec(`
    insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by) values
      ('${ids.vehicle}', '${ids.janUsage}', now() - interval '3 days', 1000, 'manual', '${jan.id}'),
      ('${ids.ev}', null, now() - interval '1 day', 1330, 'tesla_api', null)`);
  localExec(`
    insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln, reservation_id) values
      ('${ids.vehicle}', '4417', now() - interval '3 days', 'Stacja A', 38, 231.80, '${ids.janRes}'),
      ('${ids.vehicle}', '4417', now() - interval '2 days', 'Stacja B', 52, 317.20, null)`);
  localExec(`
    insert into public.alerts (id, rule_code, vehicle_id, period, explanation, dedupe_key)
    values ('${ids.alert}', 'R-02', '${ids.vehicle}', tstzrange(now() - interval '2 days', now() - interval '2 days' + interval '1 hour', '[)'),
            'Transakcja poza rezerwacją.', 'R-02:${runId}')`);
  localExec(`insert into public.alert_people (alert_id, user_id, basis) values ('${ids.alert}', '${jan.id}', 'najbliższa rezerwacja')`);
});

afterAll(() => {
  if (!verifiedLocal) return;
  // Kolejność według kluczy obcych. Wpisy dziennika zostają (nie da się ich usunąć, także w testach).
  const users = [admin, jan, ewa, accounting].filter(Boolean).map((a) => `'${a.id}'`).join(",");
  localExec(`delete from public.alert_people where alert_id = '${ids.alert}'`);
  localExec(`delete from public.alerts where id = '${ids.alert}'`);
  localExec(`delete from public.fuel_transactions where vehicle_id = '${ids.vehicle}'`);
  localExec(`delete from public.odometer_readings where vehicle_id in ('${ids.vehicle}', '${ids.ev}')`);
  localExec(`delete from public.vehicle_usages where reservation_id in (select id from public.reservations where vehicle_id = '${ids.vehicle}')`);
  localExec(`delete from public.reservations where vehicle_id = '${ids.vehicle}'`);
  localExec(`delete from public.vehicles where id in ('${ids.vehicle}', '${ids.ev}')`);
  localExec(`delete from public.invitations where email like '%@${domain}' or email = '${vipEmail}'`);
  if (users) localExec(`delete from auth.users where id in (${users})`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

describe("Z-01: użytkownik nie nadaje sobie roli żadną drogą", () => {
  it("a) UPDATE user_roles na sobie: brak uprawnień", async () => {
    const { error } = await jan.client.from("user_roles").update({ role: "admin" }).eq("user_id", jan.id);
    expect(error?.code).toBe("42501");
    expect(roleOf(jan.id)).toBe("employee");
  });

  it("b) INSERT do user_roles: brak uprawnień", async () => {
    const { error } = await jan.client.from("user_roles").upsert({ user_id: jan.id, role: "admin" });
    expect(error?.code).toBe("42501");
    expect(roleOf(jan.id)).toBe("employee");
  });

  it("c) RPC admin_set_role na sobie: odmowa w funkcji", async () => {
    const { error } = await jan.client.rpc("admin_set_role", { p_user_id: jan.id, p_role: "admin" });
    expect(error?.code).toBe("42501");
    expect(roleOf(jan.id)).toBe("employee");
  });

  it("d) rola w user_metadata (auth.updateUser) nic nie daje", async () => {
    const update = await jan.client.auth.updateUser({ data: { role: "admin", app_role: "admin", is_admin: true } });
    expect(update.error).toBeNull();
    const refreshed = await jan.client.auth.refreshSession();
    expect(refreshed.data.user?.user_metadata.role).toBe("admin"); // metadane się zmieniły, ale nikt ich nie czyta

    const setRole = await jan.client.rpc("admin_set_role", { p_user_id: ewa.id, p_role: "accounting" });
    expect(setRole.error?.code).toBe("42501");
    const audit = await jan.client.from("audit_log").select("id");
    expect(audit.data).toEqual([]);
    expect(roleOf(jan.id)).toBe("employee");
  });

  it("e) zaproszenie to druga droga do roli: pracownik nie zaprasza (D2)", async () => {
    const rpc = await jan.client.rpc("admin_invite", { p_email: `kolega-${runId}@zaproszeni.test`, p_role: "admin" });
    expect(rpc.error?.code).toBe("42501");
    const insert = await jan.client.from("invitations").insert({
      email: `kolega-${runId}@zaproszeni.test`, role: "admin", invited_by: jan.id, expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(insert.error?.code).toBe("42501");
  });

  it("f) profil (is_active) i rola przez PATCH na profiles: brak uprawnień", async () => {
    const { error } = await jan.client.from("profiles").update({ is_active: true }).eq("id", jan.id);
    expect(error?.code).toBe("42501");
  });
});

describe("odczyt cudzych danych (wymaganie 8)", () => {
  it("pracownik widzi tylko swoje rezerwacje, także przy filtrze na cudze id i user_id", async () => {
    const own = await jan.client.from("reservations").select("id").eq("vehicle_id", ids.vehicle);
    expect(own.data?.map((r) => r.id)).toEqual([ids.janRes]);
    const byId = await jan.client.from("reservations").select("*").eq("id", ids.ewaRes);
    expect(byId.data).toEqual([]);
    const byUser = await jan.client.from("reservations").select("*").eq("user_id", ewa.id);
    expect(byUser.data).toEqual([]);
  });

  it("liczniki i paliwo: tylko własne, bez odczytów z API i transakcji poza rezerwacją", async () => {
    const odometer = await jan.client.from("odometer_readings").select("km").eq("vehicle_id", ids.vehicle);
    expect(odometer.data?.map((r) => Number(r.km))).toEqual([1000]);
    const apiOdometer = await jan.client.from("odometer_readings").select("km").eq("vehicle_id", ids.ev);
    expect(apiOdometer.data).toEqual([]);
    const fuel = await jan.client.from("fuel_transactions").select("station").eq("vehicle_id", ids.vehicle);
    expect(fuel.data?.map((r) => r.station)).toEqual(["Stacja A"]);

    const ewaOdometer = await ewa.client.from("odometer_readings").select("km").eq("vehicle_id", ids.vehicle);
    expect(ewaOdometer.data).toEqual([]);
    const ewaFuel = await ewa.client.from("fuel_transactions").select("*").eq("vehicle_id", ids.vehicle);
    expect(ewaFuel.data).toEqual([]);
  });

  it("zajętość: cudza rezerwacja widoczna jako auto i okres, bez osoby", async () => {
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const { data, error } = await jan.client.rpc("vehicle_availability", { p_from: from, p_to: to });
    expect(error).toBeNull();
    const mine = (data as Record<string, unknown>[]).filter((r) => r.vehicle_id === ids.vehicle);
    expect(mine).toHaveLength(1);
    expect(Object.keys(mine[0]!).sort()).toEqual(["period", "vehicle_id"]);
  });

  it("profile, alerty i dziennik: pracownik widzi tylko swój profil, żadnych alertów (także o sobie)", async () => {
    const profiles = await jan.client.from("profiles").select("id");
    expect(profiles.data?.map((p) => p.id)).toEqual([jan.id]);
    const alerts = await jan.client.from("alerts").select("id");
    expect(alerts.data).toEqual([]);
    const people = await jan.client.from("alert_people").select("alert_id");
    expect(people.data).toEqual([]);
  });

  it("bez logowania (sam klucz publishable): brak dostępu do tabel", async () => {
    const reservations = await anonClient().from("reservations").select("id");
    expect(reservations.error?.code).toBe("42501");
    const availability = await anonClient().rpc("vehicle_availability", { p_from: new Date().toISOString(), p_to: new Date().toISOString() });
    expect(availability.error?.code).toBe("42501");
  });
});

describe("dziennik zmian tylko do dopisywania (wymaganie 7)", () => {
  it("admin czyta dziennik, ale nie zmienia, nie usuwa i nie dopisuje", async () => {
    const read = await admin.client.from("audit_log").select("id").limit(1);
    expect(read.error).toBeNull();
    expect(read.data).toHaveLength(1);

    const update = await admin.client.from("audit_log").update({ new_data: {} }).gte("id", 0);
    expect(update.error?.code).toBe("42501");
    const remove = await admin.client.from("audit_log").delete().gte("id", 0);
    expect(remove.error?.code).toBe("42501");
    const insert = await admin.client.from("audit_log").insert({ actor_role: "authenticated", table_name: "x", operation: "INSERT", hash: "\\x00" });
    expect(insert.error?.code).toBe("42501");
  });

  it("klucz secret (service_role, omija RLS) też nie zmienia ani nie usuwa dziennika", async () => {
    const service = anonClient(stack.secretKey);
    const update = await service.from("audit_log").update({ new_data: {} }).gte("id", 0);
    expect(update.error?.code).toBe("42501");
    const remove = await service.from("audit_log").delete().gte("id", 0);
    expect(remove.error?.code).toBe("42501");
  });

  it("łańcuch hashy spójny; weryfikacja tylko dla admina", async () => {
    const ok = await admin.client.rpc("verify_audit_chain");
    expect(ok.error).toBeNull();
    expect(ok.data).toEqual([expect.objectContaining({ valid: true, first_invalid_id: null })]);
    const denied = await accounting.client.rpc("verify_audit_chain");
    expect(denied.error?.code).toBe("42501");
  });

  it("zmiana roli przez admina trafia do dziennika z autorem", async () => {
    const changed = await admin.client.rpc("admin_set_role", { p_user_id: accounting.id, p_role: "accounting" });
    expect(changed.error).toBeNull(); // bez zmiany: brak wpisu
    const before = localSql<{ n: number }>(`select count(*)::int as n from public.audit_log where table_name = 'user_roles' and row_id = '${ewa.id}'`)[0]!.n;
    expect((await admin.client.rpc("admin_set_role", { p_user_id: ewa.id, p_role: "accounting" })).error).toBeNull();
    expect((await admin.client.rpc("admin_set_role", { p_user_id: ewa.id, p_role: "employee" })).error).toBeNull();
    const entries = localSql<{ actor_id: string; actor_role: string; new_role: string }>(
      `select actor_id, actor_role, new_data ->> 'role' as new_role from public.audit_log
        where table_name = 'user_roles' and row_id = '${ewa.id}' order by id offset ${before}`,
    );
    expect(entries).toEqual([
      { actor_id: admin.id, actor_role: "authenticated", new_role: "accounting" },
      { actor_id: admin.id, actor_role: "authenticated", new_role: "employee" },
    ]);
  });
});

describe("księgowość: tylko odczyt", () => {
  it("czyta rezerwacje i alerty, nie dodaje rezerwacji i nie zamyka alertu", async () => {
    const reservations = await accounting.client.from("reservations").select("id").eq("vehicle_id", ids.vehicle);
    expect(reservations.data).toHaveLength(2);
    const alerts = await accounting.client.from("alerts").select("id").eq("id", ids.alert);
    expect(alerts.data).toHaveLength(1);

    const insert = await accounting.client.from("reservations").insert({
      vehicle_id: ids.vehicle, user_id: accounting.id, purpose: "Próba",
      period: `[${new Date(Date.now() + 10 * 86_400_000).toISOString()},${new Date(Date.now() + 11 * 86_400_000).toISOString()})`,
    });
    expect(insert.error?.code).toBe("42501");
    const close = await accounting.client.rpc("close_alert", { p_alert_id: ids.alert, p_comment: "Wyjaśnione z kierowcą." });
    expect(close.error?.code).toBe("42501");
  });
});

describe("rezerwacje przez API", () => {
  it("nakładająca się rezerwacja odrzucona przez bazę (EXCLUDE)", async () => {
    const start = Date.now() + 86_400_000 + 3_600_000;
    const { error } = await jan.client.from("reservations").insert({
      vehicle_id: ids.vehicle, user_id: jan.id, purpose: "Nakłada się",
      period: `[${new Date(start).toISOString()},${new Date(start + 3_600_000).toISOString()})`,
    });
    expect(error?.code).toBe("23P01");
  });

  it("pracownik nie rezerwuje za kogoś i nie ustawia daty utworzenia (Z-06)", async () => {
    const period = `[${new Date(Date.now() + 20 * 86_400_000).toISOString()},${new Date(Date.now() + 21 * 86_400_000).toISOString()})`;
    const forOther = await jan.client.from("reservations").insert({ vehicle_id: ids.vehicle, user_id: ewa.id, period, purpose: "Za kogoś" });
    expect(forOther.error?.code).toBe("42501");
    const backdated = await jan.client.from("reservations").insert({
      vehicle_id: ids.vehicle, user_id: jan.id, period, purpose: "Wstecz", created_at: "2026-11-01T00:00:00Z",
    });
    expect(backdated.error?.code).toBe("42501");
  });

  it("pracownik nie przesuwa swojej przyszłej rezerwacji w przeszłość (przegląd F3, W1, Z-06)", async () => {
    const day = 86_400_000;
    const created = await jan.client
      .from("reservations")
      .insert({
        vehicle_id: ids.vehicle, user_id: jan.id, purpose: "Przyszła",
        period: `[${new Date(Date.now() + 40 * day).toISOString()},${new Date(Date.now() + 40 * day + 3_600_000).toISOString()})`,
      })
      .select("id")
      .single();
    expect(created.error).toBeNull();

    const moved = await jan.client
      .from("reservations")
      .update({ period: `[${new Date(Date.now() - 2 * day).toISOString()},${new Date(Date.now() - 2 * day + 3_600_000).toISOString()})` })
      .eq("id", created.data!.id);
    // F4: trigger progów odrzuca przed polityką (FG001); polityka WITH CHECK zostaje jako druga warstwa.
    expect(moved.error?.code).toBe("FG001");
    const forged = await jan.client.from("reservations").update({ period_set_at: "2026-01-01T00:00:00Z" }).eq("id", created.data!.id);
    expect(forged.error?.code).toBe("42501");
  });

  it("alert: admin powiązany z alertem nie zamyka go, inny admin tak (Z-07)", async () => {
    // jan jest powiązany z alertem; nadajemy mu rolę admin na czas testu.
    expect((await admin.client.rpc("admin_set_role", { p_user_id: jan.id, p_role: "admin" })).error).toBeNull();
    const own = await jan.client.rpc("close_alert", { p_alert_id: ids.alert, p_comment: "Zamykam alert o sobie." });
    expect(own.error?.code).toBe("42501");
    const other = await admin.client.rpc("close_alert", { p_alert_id: ids.alert, p_comment: "Wyjaśnione: delegacja w kalendarzu." });
    expect(other.error).toBeNull();
    expect((await admin.client.rpc("admin_set_role", { p_user_id: jan.id, p_role: "employee" })).error).toBeNull();
  });
});

describe("konto wyłączone (Z-17) i zmiana e-maila (W2)", () => {
  it("wyłączone konto z ważnym JWT nie widzi danych i nie rezerwuje", async () => {
    expect((await admin.client.rpc("admin_set_active", { p_user_id: ewa.id, p_active: false })).error).toBeNull();
    try {
      const reservations = await ewa.client.from("reservations").select("id");
      expect(reservations.data).toEqual([]);
      const vehicles = await ewa.client.from("vehicles").select("id");
      expect(vehicles.data).toEqual([]);
      const insert = await ewa.client.from("reservations").insert({
        vehicle_id: ids.vehicle, user_id: ewa.id, purpose: "Po wyłączeniu",
        period: `[${new Date(Date.now() + 30 * 86_400_000).toISOString()},${new Date(Date.now() + 31 * 86_400_000).toISOString()})`,
      });
      expect(insert.error?.code).toBe("42501");
    } finally {
      expect((await admin.client.rpc("admin_set_active", { p_user_id: ewa.id, p_active: true })).error).toBeNull();
    }
  });

  it("zmiana e-maila na adres z zaproszeniem admina nie zmienia roli ani nie zużywa zaproszenia", async () => {
    expect((await admin.client.rpc("admin_invite", { p_email: vipEmail, p_role: "admin", p_valid_days: 1 })).error).toBeNull();
    // Zmiana adresu bez hooka (jak po potwierdzeniu zmiany e-maila). Klucz secret tylko do przygotowania stanu.
    const service = anonClient(stack.secretKey);
    const changed = await service.auth.admin.updateUserById(jan.id, { email: vipEmail, email_confirm: true });
    expect(changed.error).toBeNull();

    await jan.client.auth.refreshSession();
    const setRole = await jan.client.rpc("admin_set_role", { p_user_id: ewa.id, p_role: "accounting" });
    expect(setRole.error?.code).toBe("42501");
    expect(roleOf(jan.id)).toBe("employee");
    const [invitation] = localSql<{ used_at: string | null }>(`select used_at from public.invitations where email = '${vipEmail}'`);
    expect(invitation?.used_at).toBeNull();
  });

  it("drugie otwarte zaproszenie na ten sam adres odrzucone; invited_by = admin (D2)", async () => {
    const second = await admin.client.rpc("admin_invite", { p_email: vipEmail, p_role: "employee", p_valid_days: 1 });
    expect(second.error?.code).toBe("23505");
    const [row] = localSql<{ invited_by: string; bootstrap: boolean }>(
      `select invited_by, bootstrap from public.invitations where email = '${email("ksiegowa")}'`,
    );
    expect(row).toEqual({ invited_by: admin.id, bootstrap: false });
  });
});
