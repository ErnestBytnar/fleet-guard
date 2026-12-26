import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { loadFacts } from "@/lib/rules/facts";
import { recordAlerts, toRpcPayload } from "@/lib/rules/record";
import { defaultParams } from "@/lib/rules/params";
import { evaluate, RULES } from "@/lib/rules/registry";
import { loadRuleVersions } from "@/lib/rules/versions";
import { monthBounds } from "@/lib/time";
import { TASK_INPUT } from "../golden/task-data";
import { localExec, localSql, localStack } from "./local-stack";

// Silnik reguł na prawdziwej bazie (F6): fakty z seeda (dane zadania) wczytane kluczem secret dają DOKŁADNIE te
// same szkice alertów co test golden na danych w pamięci; zapis przez record_alerts jest idempotentny.
// Wymaga `pnpm supabase start` i bazy po `pnpm supabase db reset` (seed z danymi zadania).

let admin: SupabaseClient;
const november = monthBounds("2026-11")[0];

beforeAll(() => {
  const { apiUrl, secretKey } = localStack();
  // Klucz secret: tak samo jak lib/rules/engine.ts (reguły widzą dane wszystkich, zapis tylko service_role).
  admin = createClient(apiUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  // Alerty z poprzednich uruchomień (lokalna baza): od zera, żeby policzyć nowe.
  localExec("delete from public.alert_people");
  localExec("delete from public.alerts");
});

describe("silnik reguł na bazie z seedem", () => {
  it("fakty z bazy = dane zadania: te same szkice alertów co golden", async () => {
    const facts = await loadFacts(admin, november);
    const fromDb = toRpcPayload(evaluate(facts));
    const fromTask = toRpcPayload(evaluate(TASK_INPUT));
    expect(fromDb.map((a) => a.dedupe_key)).toEqual(fromTask.map((a) => a.dedupe_key));
    expect(fromDb).toEqual(fromTask);
  });

  it("fakty z bazy: autor zwrotu (checked_in_by, R-09) czytelny kluczem secret; w seedzie zwraca osoba z rezerwacji", async () => {
    const facts = await loadFacts(admin, november);
    const owner = new Map(facts.reservations.map((r) => [r.id, r.userId]));
    expect(facts.usages).toHaveLength(11);
    for (const u of facts.usages) expect(u.checkedInBy).toBe(owner.get(u.reservationId));
  });

  it("zapis: 9 nowych alertów, ponownie 0; osoby powiązane zapisane", async () => {
    const drafts = evaluate(await loadFacts(admin, november));
    expect(await recordAlerts(admin, drafts)).toBe(9);
    expect(await recordAlerts(admin, drafts)).toBe(0);
    const [row] = localSql<{ alerts: number; people: number; open: number }>(
      "select (select count(*)::int from public.alerts) as alerts, (select count(*)::int from public.alert_people) as people, " +
        "(select count(*)::int from public.alerts where status = 'open') as open",
    );
    expect(row).toEqual({ alerts: 9, people: drafts.reduce((s, d) => s + d.people.length, 0), open: 9 });
  });

  it("wersja 1 reguł w bazie = progi domyślne z kodu; alerty zapisane z wersją i progami (D-051)", async () => {
    const versions = await loadRuleVersions(admin);
    expect(Object.keys(versions).sort()).toEqual(RULES.map((r) => r.code));
    for (const rule of RULES) expect(versions[rule.code], rule.code).toEqual({ version: 1, params: defaultParams(rule.params) });
    const rows = localSql<{ rule_code: string; rule_version: number; rule_params: Record<string, number> }>(
      "select rule_code, rule_version, rule_params from public.alerts order by rule_code",
    );
    expect(rows.length).toBe(9);
    for (const row of rows) {
      expect(row.rule_version).toBe(1);
      expect(row.rule_params).toEqual(versions[row.rule_code]!.params);
    }
  });

  it("klucz secret nie zmienia wersji reguł", async () => {
    const insert = await admin.from("rule_versions").insert({ rule_code: "R-03", version: 9, params: {}, comment: "Próba kluczem secret." });
    expect(insert.error?.code).toBe("42501");
  });

  it("klucz secret nie czyta celu rezerwacji ani profili i nie pisze alertów wprost", async () => {
    const purpose = await admin.from("reservations").select("purpose").limit(1);
    expect(purpose.error?.code).toBe("42501");
    const profiles = await admin.from("profiles").select("email").limit(1);
    expect(profiles.error?.code).toBe("42501");
    const insert = await admin.from("alerts").insert({ rule_code: "R-99", vehicle_id: TASK_INPUT.vehicles[0]!.id, period: "[2026-11-01,2026-11-02)", explanation: "x", dedupe_key: "x" });
    expect(insert.error?.code).toBe("42501");
  });

  it("klucz publishable (anon) nie zapisuje alertów", async () => {
    const { apiUrl, publishableKey } = localStack();
    const anon = createClient(apiUrl, publishableKey, { auth: { persistSession: false } });
    const { error } = await anon.rpc("record_alerts", { p_alerts: [] });
    expect(error).not.toBeNull();
  });
});

// D-036 (przegląd F8, ustalenie 2): admin może zarezerwować auto dla innej osoby; autor rezerwacji jest osobą
// powiązaną z alertem, więc silnik musi go znać. Klucz secret czyta reservations.created_by.
describe("autor rezerwacji w faktach silnika", () => {
  it("rezerwacja Anny utworzona przez Marka: createdBy w faktach, Marek powiązany z alertem okresu", async () => {
    const id = "39999999-0000-4000-8000-000000000001";
    localExec(
      `insert into public.reservations (id, vehicle_id, user_id, created_by, period, purpose, status, created_at)
       values ('${id}', '${TASK_INPUT.vehicles[0]!.id}', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004',
               tstzrange('2026-11-11 08:00+01', '2026-11-11 10:00+01', '[)'), 'Test API D-036', 'booked', '2026-11-10 08:00+01')`,
    );
    try {
      const facts = await loadFacts(admin, november);
      expect(facts.reservations.find((r) => r.id === id)?.createdBy).toBe("20000000-0000-4000-8000-000000000004");
      const r01 = evaluate(facts).find((a) => a.ruleCode === "R-01");
      // Marek ma też własną rezerwację w okresie: jedna osoba, podstawy połączone (merge).
      const marek = r01?.people.find((p) => p.userId === "20000000-0000-4000-8000-000000000004");
      expect(marek?.basis).toContain("rezerwację utworzyła inna osoba");
    } finally {
      localExec(`delete from public.reservations where id = '${id}'`);
    }
  });
});

// D-037: R-10 na bazie. Nieodebrana rezerwacja Tesli (status booked) z przeszłości, którą Anna dostała od Marka,
// i przejazd w jej okresie: jeden alert R-10 z Anną i Markiem jako osobami powiązanymi. R-06 milczy (przejazd
// jest pokryty), więc bez R-10 nie byłoby żadnego alertu (luka z A2).
describe("R-10 na bazie: zdarzenie w rezerwacji bez wydania", () => {
  it("przejazd w nieodebranej rezerwacji utworzonej przez inną osobę: R-10 z autorem w osobach powiązanych", async () => {
    const tesla = TASK_INPUT.vehicles.find((v) => v.kind === "ev")!.id;
    const reservationId = "39999999-0000-4000-8000-000000000002";
    const driveId = "39999999-0000-4000-8000-000000000003";
    localExec(
      `insert into public.reservations (id, vehicle_id, user_id, created_by, period, purpose, status, created_at)
       values ('${reservationId}', '${tesla}', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004',
               tstzrange('2026-11-21 10:00+01', '2026-11-21 14:00+01', '[)'), 'Test API D-037', 'booked', '2026-11-20 08:00+01')`,
    );
    localExec(
      `insert into public.tesla_drives (id, vehicle_id, external_id, started_at, ended_at, distance_km)
       values ('${driveId}', '${tesla}', 'test-api-d037', '2026-11-21 10:30+01', '2026-11-21 11:30+01', 40)`,
    );
    try {
      const drafts = evaluate(await loadFacts(admin, november));
      const r10 = drafts.filter((a) => a.ruleCode === "R-10");
      expect(r10).toHaveLength(1);
      expect(r10[0]!.dedupeKey).toBe(`R-10:${reservationId}:${driveId}`);
      expect(r10[0]!.people.map((p) => p.userId)).toEqual(["20000000-0000-4000-8000-000000000001", "20000000-0000-4000-8000-000000000004"]);
      expect(drafts.some((a) => a.ruleCode === "R-06" && JSON.stringify(a.evidence).includes(driveId))).toBe(false);
      // Zapis przez record_alerts: kod R-10 przechodzi walidację bazy (^R-[0-9]{2}$).
      expect(await recordAlerts(admin, r10)).toBe(1);
    } finally {
      localExec("delete from public.alert_people where alert_id in (select id from public.alerts where rule_code = 'R-10')");
      localExec("delete from public.alerts where rule_code = 'R-10'");
      localExec(`delete from public.tesla_drives where id = '${driveId}'`);
      localExec(`delete from public.reservations where id = '${reservationId}'`);
    }
  });
});
