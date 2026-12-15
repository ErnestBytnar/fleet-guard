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
const ids = { ice: randomUUID(), ev: randomUUID(), ice2: randomUUID() };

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
  localExec(`
    insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
      ('${ids.ice2}', 'TSJ ${tag}', 'Spalinowe F4 bis', 'ice', 50, 6.5)`);
});

afterAll(() => {
  if (!verifiedLocal) return;
  const users = [admin, jan, ewa, accounting].filter(Boolean).map((a) => `'${a.id}'`).join(",");
  const vehicles = `('${ids.ice}', '${ids.ev}', '${ids.ice2}')`;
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
    // D-040: anulowanie w oknie 30 min przed początkiem zostawia ślad [początek, początek + 1 s) ze statusem booked
    // (tolerancja pokrycia zdarzeń). Sprzątanie: ślad blokowałby wcześniejsze wydanie w kolejnych testach (FG018).
    const stub = await ewa.client.from("reservations").select("status, period").eq("id", next.data!.id).single();
    expect(stub.data?.status).toBe("booked");
    const stubPeriod = parseTstzRange(String(stub.data?.period));
    expect(stubPeriod.end.getTime() - stubPeriod.start.getTime()).toBe(1000);
    localExec(`update public.reservations set status = 'cancelled' where id = '${next.data!.id}'`);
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
    // D-040: anulowanie 1 min przed początkiem zostawia ślad 1 s (booked); sprzątanie jak w pierwszym teście.
    localExec(`update public.reservations set status = 'cancelled' where id = '${created.data!.id}'`);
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

describe("poprawki po przeglądzie F4 (D-032)", () => {
  it("W1: admin zwraca cudze, niezwrócone auto z powodem; pracownik i księgowość nie", async () => {
    const start = Date.now() + 2 * 60_000; // po minimalnym okresie zwróconej wcześniej rezerwacji
    const created = await reserve(ewa, ids.ice, start, start + HOUR, "Zostawione auto");
    expect(created.error).toBeNull();
    const id = created.data!.id;
    expect((await ewa.client.rpc("check_out", { p_reservation_id: id, p_odometer_km: 5060 })).error).toBeNull();

    const reason = "Pracownica na urlopie, auto stoi na parkingu.";
    const byJan = await jan.client.rpc("admin_check_in", { p_reservation_id: id, p_odometer_km: 5070, p_reason: reason });
    expect(byJan.error?.code).toBe("42501");
    const byAccounting = await accounting.client.rpc("admin_check_in", { p_reservation_id: id, p_odometer_km: 5070, p_reason: reason });
    expect(byAccounting.error?.code).toBe("42501");
    const byAdmin = await admin.client.rpc("admin_check_in", { p_reservation_id: id, p_odometer_km: 5070, p_reason: reason });
    expect(byAdmin.error).toBeNull();

    // Osoba z rezerwacji widzi, kto i dlaczego zwrócił auto.
    const usage = await ewa.client.from("vehicle_usages").select("checked_in_by, admin_check_in_reason").eq("reservation_id", id).single();
    expect(usage.data).toEqual({ checked_in_by: admin.id, admin_check_in_reason: reason });
    const status = await ewa.client.from("reservations").select("status").eq("id", id).single();
    expect(status.data?.status).toBe("returned");
  });

  it("W2: wydanie przed początkiem nie wchodzi w cudzą, nieodebraną rezerwację", async () => {
    const now = Date.now();
    const ewaRes = await reserve(ewa, ids.ice2, now, now + 15 * 60_000, "Ewa: kwadrans");
    expect(ewaRes.error).toBeNull();
    const janRes = await reserve(jan, ids.ice2, now + 15 * 60_000, now + HOUR, "Jan: po Ewie");
    expect(janRes.error).toBeNull();

    const early = await jan.client.rpc("check_out", { p_reservation_id: janRes.data!.id, p_odometer_km: 100 });
    expect(early.error?.code).toBe("FG018");
    expect(early.error?.message).not.toContain("Ewa");

    expect((await ewa.client.rpc("cancel_reservation", { p_reservation_id: ewaRes.data!.id })).error).toBeNull();
    expect((await jan.client.rpc("check_out", { p_reservation_id: janRes.data!.id, p_odometer_km: 100 })).error).toBeNull();
    expect((await jan.client.rpc("check_in", { p_reservation_id: janRes.data!.id, p_odometer_km: 110 })).error).toBeNull();
  });

  it("D3a: limit 5 aktywnych także przy kilku wierszach w jednym zapisie", async () => {
    const active = () =>
      localSql<{ n: number }>(
        `select count(*)::int as n from public.reservations where user_id = '${ewa.id}' and status in ('booked', 'in_use') and upper(period) > now()`,
      )[0]!.n;
    const base = Date.now() + 80 * 24 * HOUR;
    const row = (i: number) => ({ vehicle_id: ids.ice2, user_id: ewa.id, period: range(base + i * 2 * HOUR, base + i * 2 * HOUR + HOUR), purpose: `Seria ${i}` });
    const start = active();
    const fill = await ewa.client.from("reservations").insert([0, 1, 2, 3].slice(start).map(row));
    expect(fill.error).toBeNull();
    expect(active()).toBe(4);

    const batch = await ewa.client.from("reservations").insert([row(10), row(11)]);
    expect(batch.error?.code).toBe("FG004");
    expect(active()).toBe(4); // cały zapis wycofany, także pierwszy wiersz
  });

  it("D3b: skrócenie własnej rezerwacji zostawia period_set_at, wydłużenie ustawia nowe", async () => {
    const [res] = localSql<{ id: string; period_set_at: string }>(
      `select id, period_set_at from public.reservations where user_id = '${ewa.id}' and purpose = 'Seria 0'`,
    );
    const base = Date.now() + 80 * 24 * HOUR;
    const shorter = await ewa.client.from("reservations").update({ period: range(base, base + 30 * 60_000) }).eq("id", res!.id).select("id");
    expect(shorter.error).toBeNull();
    expect(shorter.data).toHaveLength(1);
    const afterShort = localSql<{ period_set_at: string }>(`select period_set_at from public.reservations where id = '${res!.id}'`)[0]!;
    expect(afterShort.period_set_at).toBe(res!.period_set_at);

    const longer = await ewa.client.from("reservations").update({ period: range(base, base + HOUR + 30 * 60_000) }).eq("id", res!.id).select("id");
    expect(longer.error).toBeNull();
    const afterLong = localSql<{ moved: boolean }>(`select period_set_at > '${res!.period_set_at}'::timestamptz as moved from public.reservations where id = '${res!.id}'`)[0]!;
    expect(afterLong.moved).toBe(true);

    // Sprzątanie: limit Ewy wraca do zera dla kolejnych testów.
    localExec(`update public.reservations set status = 'cancelled' where user_id = '${ewa.id}' and purpose like 'Seria %'`);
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
