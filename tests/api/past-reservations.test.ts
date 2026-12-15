import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadFacts } from "@/lib/rules/facts";
import { evaluate } from "@/lib/rules/registry";
import type { AlertDraft } from "@/lib/rules/types";
import { warsawMonthStart } from "@/lib/time";
import { localExec, localSql, localStack, type LocalStack } from "./local-stack";

// D-039 (audyt A-01): atak z audytu przez prawdziwe API. Pracownik brał auto bez wydania w systemie i tankował,
// a przed importem pliku operatora anulował własną, już zakończoną rezerwację; reguły wskazywały wtedy osoby
// z sąsiednich rezerwacji. Teraz anulowanie po końcu jest odrzucane, a anulowanie rozpoczętej rezerwacji skraca ją
// do teraz, więc reguły dalej widzą jej miniony czas. Admin przez REST też nie zmienia przeszłości.
// Alertów nie zapisujemy (tylko szkice z evaluate), żeby nie zmieniać stanu innych testów.

const runId = randomUUID().slice(0, 8);
const domain = `d039-${runId}.test`;

type Account = { id: string; client: SupabaseClient };

let stack: LocalStack;
let service: SupabaseClient;
let admin: Account;
let jan: Account;
let ewa: Account;
let marek: Account;
const ids = { vehicle: randomUUID(), ewaRes: randomUUID(), janEnded: randomUUID(), janStarted: randomUUID(), marekRes: randomUUID(), adminRes: randomUUID() };

async function signUp(address: string): Promise<Account> {
  const client = createClient(stack.apiUrl, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signUp({ email: address, password: `D39-${randomUUID()}` });
  if (error || !data.user || !data.session) throw new Error(`Rejestracja ${address} nie powiodła się: ${error?.message}`);
  return { id: data.user.id, client };
}

// Godzina h dnia sprzed d dni (UTC), jako wyrażenie SQL.
const day = (d: number, h: number) => `date_trunc('day', now()) - interval '${d} day' + interval '${h} hour'`;

async function drafts(): Promise<AlertDraft[]> {
  const facts = await loadFacts(service, warsawMonthStart(new Date(), -3), new Date());
  return evaluate(facts).filter((d) => d.vehicleId === ids.vehicle);
}

// Sprzątanie: auto, rezerwacje i transakcje tego pliku zostawiałyby dodatkowe alerty w testach reguł na seedzie
// (rules-engine, tessie-sync), gdy uruchamiają się po nim (kolejność plików w CI).
afterAll(() => {
  if (!stack) return;
  const users = [admin, jan, ewa, marek].filter(Boolean).map((a) => `'${a.id}'`).join(",");
  localExec(`delete from public.fuel_transactions where vehicle_id = '${ids.vehicle}'`);
  localExec(`delete from public.vehicle_usages where reservation_id in (select id from public.reservations where vehicle_id = '${ids.vehicle}')`);
  localExec(`delete from public.reservations where vehicle_id = '${ids.vehicle}'`);
  localExec(`delete from public.vehicles where id = '${ids.vehicle}'`);
  localExec(`delete from public.invitations where email like '%@${domain}'`);
  if (users) localExec(`delete from auth.users where id in (${users})`);
  localExec(`delete from public.allowed_domains where domain = '${domain}'`);
});

const names = () => new Map([[jan.id, "jan"], [ewa.id, "ewa"], [marek.id, "marek"], [admin.id, "admin"]]);
const summary = (list: AlertDraft[]) => list.map((d) => ({ rule: d.ruleCode, people: d.people.map((p) => names().get(p.userId) ?? p.userId).sort() }));

beforeAll(async () => {
  stack = localStack();
  service = createClient(stack.apiUrl, stack.secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  localExec(`insert into public.allowed_domains (domain) values ('${domain}')`);
  localExec(`insert into public.invitations (email, role, bootstrap, expires_at) values ('admin@${domain}', 'admin', true, now() + interval '1 hour')`);
  admin = await signUp(`admin@${domain}`);
  jan = await signUp(`jan@${domain}`);
  ewa = await signUp(`ewa@${domain}`);
  marek = await signUp(`marek@${domain}`);

  localExec(`insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km)
    values ('${ids.vehicle}', 'DD ${runId.slice(0, 4).toUpperCase()}', 'Auto D-039', 'ice', 50, 6.5)`);
  // Rezerwacje zrobione z wyprzedzeniem (10 dni temu). Ewa i Marek odebrali i zwrócili auto; Jan nie odebrał
  // ani zakończonej (3 dni temu), ani trwającej (od godziny). Admin: własna zakończona, nieodebrana.
  localExec(`insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at) values
    ('${ids.ewaRes}', '${ids.vehicle}', '${ewa.id}', tstzrange(${day(5, 8)}, ${day(5, 12)}), 'Klient', 'returned', now() - interval '10 days'),
    ('${ids.adminRes}', '${ids.vehicle}', '${admin.id}', tstzrange(${day(4, 8)}, ${day(4, 12)}), 'Serwis', 'booked', now() - interval '10 days'),
    ('${ids.janEnded}', '${ids.vehicle}', '${jan.id}', tstzrange(${day(3, 8)}, ${day(3, 16)}), 'Klient', 'booked', now() - interval '10 days'),
    ('${ids.marekRes}', '${ids.vehicle}', '${marek.id}', tstzrange(${day(1, 8)}, ${day(1, 12)}), 'Urząd', 'returned', now() - interval '10 days'),
    ('${ids.janStarted}', '${ids.vehicle}', '${jan.id}', tstzrange(now() - interval '1 hour', now() + interval '3 hours'), 'Klient', 'booked', now() - interval '10 days')`);
  localExec(`insert into public.vehicle_usages (reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
    ('${ids.ewaRes}', ${day(5, 8)}, '${ewa.id}', ${day(5, 12)}, '${ewa.id}'),
    ('${ids.marekRes}', ${day(1, 8)}, '${marek.id}', ${day(1, 12)}, '${marek.id}')`);
  // Tankowania w środku okresów Jana (plik operatora przychodzi później).
  localExec(`insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln) values
    ('${ids.vehicle}', '2222', ${day(3, 12)}, 'Orlen', 30, 200),
    ('${ids.vehicle}', '2222', now() - interval '30 minutes', 'Shell', 20, 130)`);
});

describe("D-039: przeszłości rezerwacji nie da się anulować ani skrócić", () => {
  it("atak z audytu: pracownik nie anuluje zakończonej rezerwacji, reguły dalej wskazują jego", async () => {
    const before = summary(await drafts());
    expect(before.filter((d) => d.people.includes("jan")).length).toBeGreaterThan(0);

    const { error } = await jan.client.rpc("cancel_reservation", { p_reservation_id: ids.janEnded });
    expect(error?.code).toBe("FG012");
    const [row] = localSql<{ status: string }>(`select status::text as status from public.reservations where id = '${ids.janEnded}'`);
    expect(row?.status).toBe("booked");

    const after = summary(await drafts());
    expect(after).toEqual(before);
    expect(after.some((d) => d.rule === "R-02")).toBe(false);
  });

  it("anulowanie rozpoczętej rezerwacji skraca ją do teraz; tankowanie z minionej części dalej wskazuje Jana", async () => {
    const { error } = await jan.client.rpc("cancel_reservation", { p_reservation_id: ids.janStarted });
    expect(error).toBeNull();
    const [row] = localSql<{ status: string; ended: boolean }>(
      `select status::text as status, upper(period) <= now() as ended from public.reservations where id = '${ids.janStarted}'`,
    );
    expect(row).toEqual({ status: "booked", ended: true });

    const shell = (await drafts()).filter((d) => d.explanation.includes("Shell"));
    expect(shell.length).toBeGreaterThan(0);
    for (const d of shell) {
      expect(d.ruleCode).not.toBe("R-02");
      expect(d.people.map((p) => p.userId)).toContain(jan.id);
    }
  });

  it("admin przez REST nie anuluje cudzej ani nie skraca własnej zakończonej rezerwacji", async () => {
    const cancel = await admin.client.from("reservations").update({ status: "cancelled" }).eq("id", ids.janEnded).select("id");
    expect(cancel.error?.code).toBe("FG006");
    const shrink = await admin.client
      .from("reservations")
      .update({ period: `[${new Date(Date.now() - 4 * 864e5).toISOString()},${new Date(Date.now() - 4 * 864e5 + 15 * 60_000).toISOString()})` })
      .eq("id", ids.adminRes)
      .select("id");
    expect(shrink.error?.code).toBe("FG006");
  });

  it("admin poprawia cudzą zakończoną rezerwację tylko funkcją z komentarzem; własnej wcale", async () => {
    const own = await admin.client.rpc("admin_amend_reservation", {
      p_reservation_id: ids.adminRes, p_period: null, p_cancel: true, p_reason: "Moja rezerwacja do usunięcia",
    });
    expect(own.error?.code).toBe("42501");
    const noReason = await admin.client.rpc("admin_amend_reservation", {
      p_reservation_id: ids.janEnded, p_period: null, p_cancel: true, p_reason: "",
    });
    expect(noReason.error?.code).toBe("22023");
    const byEmployee = await ewa.client.rpc("admin_amend_reservation", {
      p_reservation_id: ids.janEnded, p_period: null, p_cancel: true, p_reason: "Pracownica próbuje poprawić",
    });
    expect(byEmployee.error?.code).toBe("42501");
  });
});
