import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseTstzRange } from "@/lib/time";
import { localExec, localSql, localStack, type LocalStack } from "./local-stack";

// F4 przez API Supabase (klucz publishable + prawdziwy JWT), czyli tak, jak zaatakuje użytkownik z kontem:
// wydanie, zwrot i licznik tylko przez funkcje bazy, tylko własna rezerwacja, licznik się nie cofa,
// wcześniejszy zwrot zwalnia auto, progi rezerwacji, księgowość bez zapisu (wymagania 3, 4, 8; Z-04, Z-06).

const runId = randomUUID().slice(0, 8);
const domain = `f4-${runId}.test`;
const tag = runId.slice(0, 5).toUpperCase();
const email = (local: string) => `${local}@${domain}`;
const HOUR = 3_600_000;

type Account = { id: string; client: SupabaseClient };

let stack: LocalStack;
let verifiedLocal = false;
let admin: Account;
let jan: Account;
let ewa: Account;
let accounting: Account;
const ids = { ice: randomUUID(), ev: randomUUID() };

function anonClient(): SupabaseClient {
  return createClient(stack.apiUrl, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signUp(address: string): Promise<Account> {
  const client = anonClient();
  const { data, error } = await client.auth.signUp({ email: address, password: `F4-${randomUUID()}` });
  if (error || !data.user || !data.session) throw new Error(`Rejestracja ${address} nie powiodła się: ${error?.message}`);
  return { id: data.user.id, client };
}

const range = (fromMs: number, toMs: number) => `[${new Date(fromMs).toISOString()},${new Date(toMs).toISOString()})`;

async function reserve(account: Account, vehicleId: string, fromMs: number, toMs: number, purpose = "Test F4") {
  return account.client
    .from("reservations")
    .insert({ vehicle_id: vehicleId, user_id: account.id, period: range(fromMs, toMs), purpose })
    .select("id, period, status")
    .single();
}

beforeAll(async () => {
  stack = localStack();
  const [settings] = localSql<{ allow_email_signup: boolean }>("select allow_email_signup from private.auth_settings");
  verifiedLocal = true;
  if (settings?.allow_email_signup !== true) {
    throw new Error("Lokalna flaga allow_email_signup jest wyłączona; uruchom `pnpm supabase db reset` (seed).");
  }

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
    insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
      ('${ids.ice}', 'TSI ${tag}', 'Spalinowe F4', 'ice', 50, 6.5)`);
  localExec(`insert into public.vehicles (id, plate, name, kind) values ('${ids.ev}', 'TSV ${tag}', 'Elektryczne F4', 'ev')`);
});

afterAll(() => {
  if (!verifiedLocal) return;
  const users = [admin, jan, ewa, accounting].filter(Boolean).map((a) => `'${a.id}'`).join(",");
  const vehicles = `('${ids.ice}', '${ids.ev}')`;
  localExec(`delete from public.odometer_readings where vehicle_id in ${vehicles}`);
  localExec(`delete from public.vehicle_usages where reservation_id in (select id from public.reservations where vehicle_id in ${vehicles})`);
  localExec(`delete from public.reservations where vehicle_id in ${vehicles}`);
  localExec(`delete from public.vehicles where id in ${vehicles}`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  if (users) localExec(`delete from auth.users where id in (${users})`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

describe("wydanie i zwrot przez API", () => {
  let reservationId = "";

  it("rezerwacja „teraz”, wydanie z licznikiem, wcześniejszy zwrot skraca okres i zwalnia auto", async () => {
    const now = Date.now();
    const created = await reserve(jan, ids.ice, now, now + 2 * HOUR, "Klient");
    expect(created.error).toBeNull();
    reservationId = created.data!.id;

    const out = await jan.client.rpc("check_out", { p_reservation_id: reservationId, p_odometer_km: 5000 });
    expect(out.error).toBeNull();
    const usage = await jan.client.from("vehicle_usages").select("id, checked_out_by").eq("reservation_id", reservationId).single();
    expect(usage.data?.checked_out_by).toBe(jan.id);

    const backwards = await jan.client.rpc("check_in", { p_reservation_id: reservationId, p_odometer_km: 4990 });
    expect(backwards.error?.code).toBe("FG021");

    const back = await jan.client.rpc("check_in", { p_reservation_id: reservationId, p_odometer_km: 5050 });
    expect(back.error).toBeNull();
    const after = await jan.client.from("reservations").select("status, period").eq("id", reservationId).single();
    expect(after.data?.status).toBe("returned");

    // Ewa rezerwuje to samo auto od chwili zwrotu (koniec okresu z bazy; zegar testu może się różnić o kilka ms):
    // wcześniejszy zwrot zwolnił je przed końcem pierwotnych 2 h.
    const returnedAt = parseTstzRange(String(after.data?.period)).end.getTime();
    expect(returnedAt).toBeLessThan(now + 2 * HOUR);
    const next = await reserve(ewa, ids.ice, returnedAt, returnedAt + HOUR, "Po zwrocie");
    expect(next.error).toBeNull();
    const cancel = await ewa.client.rpc("cancel_reservation", { p_reservation_id: next.data!.id });
    expect(cancel.error).toBeNull();
  });

  it("odczyty licznika i użycie widzi tylko właściciel rezerwacji", async () => {
    const own = await jan.client.from("odometer_readings").select("km").eq("vehicle_id", ids.ice).order("km");
    expect(own.data?.map((r) => Number(r.km))).toEqual([5000, 5050]);
    const foreign = await ewa.client.from("odometer_readings").select("km").eq("vehicle_id", ids.ice);
    expect(foreign.data).toEqual([]);
    const foreignUsage = await ewa.client.from("vehicle_usages").select("id").eq("reservation_id", reservationId);
    expect(foreignUsage.data).toEqual([]);
  });

  it("wydanie i zwrot w dzienniku z autorem", async () => {
    const entries = localSql<{ table_name: string; operation: string; actor_id: string }>(
      `select table_name, operation, actor_id from public.audit_log
        where actor_id = '${jan.id}' and table_name in ('vehicle_usages', 'odometer_readings') order by id`,
    );
    expect(entries.map((e) => `${e.table_name}:${e.operation}`)).toEqual([
      "vehicle_usages:INSERT",
      "odometer_readings:INSERT",
      "vehicle_usages:UPDATE",
      "odometer_readings:INSERT",
    ]);
  });
});

describe("ataki na wydanie, zwrot i licznik", () => {
  let janRes = "";

  beforeAll(async () => {
    const start = Date.now() + 5 * 60_000;
    const created = await reserve(jan, ids.ev, start, start + HOUR, "Tesla");
    expect(created.error).toBeNull();
    janRes = created.data!.id;
  });

  it("cudza rezerwacja: wydanie, zwrot i anulowanie odrzucone jak nieistniejąca", async () => {
    expect((await ewa.client.rpc("check_out", { p_reservation_id: janRes, p_odometer_km: null })).error?.code).toBe("P0002");
    expect((await ewa.client.rpc("check_in", { p_reservation_id: janRes, p_odometer_km: null })).error?.code).toBe("P0002");
    expect((await ewa.client.rpc("cancel_reservation", { p_reservation_id: janRes })).error?.code).toBe("P0002");
  });

  it("bez funkcji: użycie, odczyt i status przez tabele odrzucone", async () => {
    const usage = await jan.client.from("vehicle_usages").insert({ reservation_id: janRes });
    expect(usage.error?.code).toBe("42501");
    const reading = await jan.client.from("odometer_readings").insert({ vehicle_id: ids.ice, read_at: new Date().toISOString(), km: 1, source: "manual" });
    expect(reading.error?.code).toBe("42501");
    const status = await jan.client.from("reservations").update({ status: "returned" }).eq("id", janRes);
    expect(status.error?.code).toBe("FG005");
    const edit = await jan.client.from("odometer_readings").update({ km: 1 }).eq("vehicle_id", ids.ice);
    expect(edit.error?.code).toBe("42501");
    const remove = await jan.client.from("odometer_readings").delete().eq("vehicle_id", ids.ice);
    expect(remove.error?.code).toBe("42501");
  });

  it("absurdalny licznik (999 999) odrzucony: limit 1000 km na dobę (Z-04)", async () => {
    const start = Date.now() + 60_000; // wydanie do 15 min przed początkiem
    const created = await reserve(jan, ids.ice, start, start + HOUR, "Licznik");
    expect(created.error).toBeNull();
    const absurd = await jan.client.rpc("check_out", { p_reservation_id: created.data!.id, p_odometer_km: 999999 });
    expect(absurd.error?.code).toBe("FG022");
    const negative = await jan.client.rpc("check_out", { p_reservation_id: created.data!.id, p_odometer_km: -1 });
    expect(negative.error?.code).toBe("22023");
    const cancel = await jan.client.rpc("cancel_reservation", { p_reservation_id: created.data!.id });
    expect(cancel.error).toBeNull();
  });

  it("unieważnienie odczytu: pracownik odrzucony", async () => {
    const [reading] = localSql<{ id: string }>(`select id from public.odometer_readings where vehicle_id = '${ids.ice}' limit 1`);
    const voided = await jan.client.rpc("void_odometer_reading", { p_reading_id: reading!.id, p_reason: "Sam sobie unieważniam odczyt." });
    expect(voided.error?.code).toBe("42501");
  });

  it("księgowość: nie rezerwuje, nie wydaje, nie anuluje", async () => {
    const now = Date.now();
    const insert = await reserve(accounting, ids.ev, now + 30 * HOUR, now + 31 * HOUR);
    expect(insert.error?.code).toBe("42501");
    expect((await accounting.client.rpc("check_out", { p_reservation_id: janRes, p_odometer_km: null })).error?.code).toBe("42501");
    expect((await accounting.client.rpc("cancel_reservation", { p_reservation_id: janRes })).error?.code).toBe("42501");
  });

  it("bez logowania: funkcje F4 niedostępne", async () => {
    const out = await anonClient().rpc("check_out", { p_reservation_id: janRes, p_odometer_km: null });
    expect(out.error?.code).toBe("42501");
  });
});

describe("progi rezerwacji pracownika (Z-06, D-031)", () => {
  it("wstecz, ponad 14 dni i krócej niż 15 min odrzucone", async () => {
    const now = Date.now();
    expect((await reserve(jan, ids.ev, now - 2 * HOUR, now - HOUR)).error?.code).toBe("FG001");
    expect((await reserve(jan, ids.ev, now + 40 * 24 * HOUR, now + 55 * 24 * HOUR)).error?.code).toBe("FG002");
    expect((await reserve(jan, ids.ev, now + 40 * 24 * HOUR, now + 40 * 24 * HOUR + 10 * 60_000)).error?.code).toBe("FG003");
  });

  it("kolizja z cudzą rezerwacją odrzucona przez bazę; zajętość pokazuje auto i okres bez osoby", async () => {
    const start = Date.now() + 50 * 24 * HOUR;
    const ewaRes = await reserve(ewa, ids.ev, start, start + 2 * HOUR, "Urząd");
    expect(ewaRes.error).toBeNull();
    const clash = await reserve(jan, ids.ev, start + HOUR, start + 3 * HOUR);
    expect(clash.error?.code).toBe("23P01");

    const busy = await jan.client.rpc("vehicle_availability", {
      p_from: new Date(start).toISOString(),
      p_to: new Date(start + 3 * HOUR).toISOString(),
    });
    expect(busy.error).toBeNull();
    expect(busy.data).toEqual([{ vehicle_id: ids.ev, period: expect.any(String) }]);
  });

  it("szósta aktywna rezerwacja odrzucona", async () => {
    const active = localSql<{ n: number }>(
      `select count(*)::int as n from public.reservations where user_id = '${jan.id}' and status in ('booked', 'in_use') and upper(period) > now()`,
    )[0]!.n;
    const base = Date.now() + 60 * 24 * HOUR;
    for (let i = active; i < 5; i += 1) {
      expect((await reserve(jan, ids.ice, base + i * 2 * HOUR, base + i * 2 * HOUR + HOUR)).error).toBeNull();
    }
    expect((await reserve(jan, ids.ice, base + 20 * HOUR, base + 21 * HOUR)).error?.code).toBe("FG004");
  });
});
