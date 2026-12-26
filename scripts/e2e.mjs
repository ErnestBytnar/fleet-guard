// Test e2e ekranów bez przeglądarki (`pnpm test:e2e`): prawdziwa sesja lokalnego użytkownika w cookies (@supabase/ssr)
// i wysyłka formularzy tak, jak robi to przeglądarka bez JS (progressive enhancement Server Actions). Sprawdza
// rezerwację, odbiór i zwrot z licznikiem, podmianę id, kolizję, zmianę czasu, zajętość, księgowość, import CSV,
// alerty z zamknięciem, eksport CSV, synchronizację Tessie (atrapa, TESSIE_MODE=mock) i brak sesji.
// E2E_CRON_SECRET (opcjonalnie) = CRON_SECRET serwera: sprawdza też cron z poprawnym sekretem.
//
// Wymaga: `pnpm supabase start` (seed z autami) i `pnpm dev` (http://127.0.0.1:3000; inny adres: E2E_APP_URL,
// tylko 127.0.0.1).
// Wyłącznie LOKALNY stos: API musi być pod 127.0.0.1, a SQL idzie przez psql w kontenerze lokalnej bazy
// (`docker exec`), nie przez `supabase db query`. Skrypt zakłada konta `*@demo-*.test` i usuwa je na początku
// i na końcu. Klucza publishable z `supabase status` nie wypisuje.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const APP = process.env.E2E_APP_URL ?? "http://127.0.0.1:3000";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(APP)) throw new Error("E2E_APP_URL: tylko http://127.0.0.1:<port>; przerywam.");
const LOCAL_API_URL = "http://127.0.0.1:54321";

const projectId = /"project_id"\s*:\s*"([^"]+)"/.exec(readFileSync(`${ROOT}supabase/config.jsonc`, "utf8"))?.[1];
const DB_CONTAINER = `supabase_db_${projectId}`;

const statusRun = spawnSync("pnpm", ["exec", "supabase", "status", "-o", "json"], { cwd: ROOT, encoding: "utf8" });
if (statusRun.status !== 0) throw new Error("`supabase status` nie powiodło się; czy działa `pnpm supabase start`?");
const status = JSON.parse(statusRun.stdout);
if (status.API_URL !== LOCAL_API_URL || !status.PUBLISHABLE_KEY) {
  throw new Error(`Oczekiwano lokalnego API ${LOCAL_API_URL}; przerywam.`);
}
const KEY = status.PUBLISHABLE_KEY;

const run = Date.now().toString(36);
const domain = `demo-${run}.test`;

// SQL na lokalnej bazie jako właściciel; wyłącznie wartości wygenerowane przez skrypt.
function psql(query) {
  const r = spawnSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
    { input: query, encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`psql w ${DB_CONTAINER} nie powiodło się: ${r.stderr}`);
  return r.stdout.trim();
}
function sql(query) {
  if (/^\s*(insert|update|delete)/i.test(query) && !/returning/i.test(query)) {
    psql(query);
    return [];
  }
  return JSON.parse(psql(`select coalesce(json_agg(t), '[]') from (${query}) t`));
}

async function login(email) {
  const client = createClient(LOCAL_API_URL, KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email, password: `Pw-${run}-x9!` });
  if (error) throw error;
  const jar = new Map();
  const ssr = createServerClient(LOCAL_API_URL, KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  await ssr.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  return { id: data.user.id, cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; "), client };
}

async function get(user, path) {
  const res = await fetch(APP + path, { headers: { cookie: user.cookie }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
  return { status: res.status, location: res.headers.get("location"), html: await res.text() };
}

// Ukryte pola formularza (identyfikator akcji, id rezerwacji) + nasze wartości, jak przeglądarka bez JS.
function formFields(html, marker) {
  const form = [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(marker));
  if (!form) throw new Error(`Brak formularza z ${marker}`);
  const fields = new FormData();
  for (const m of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const name = /name="([^"]*)"/.exec(m[0])?.[1];
    const value = /value="([^"]*)"/.exec(m[0])?.[1] ?? "";
    if (name) fields.append(name, value.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  }
  return fields;
}

async function submit(user, path, html, marker, values, files = {}, extra = []) {
  const fields = formFields(html, marker);
  for (const [k, v] of Object.entries(values)) fields.append(k, v);
  for (const [k, v] of extra) fields.append(k, v); // pola z wieloma wartościami (np. kilka celów)
  for (const [k, f] of Object.entries(files)) fields.append(k, new Blob([f.content], { type: f.type ?? "text/csv" }), f.name);
  const t0 = performance.now();
  try {
    const res = await fetch(APP + path, {
      method: "POST",
      body: fields,
      headers: { cookie: user.cookie, origin: APP },
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, location: res.headers.get("location"), html: await res.text(), ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { status: 0, location: null, html: "", ms: Math.round(performance.now() - t0), error: e.name };
  }
}

const text = (html) =>
  html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;|&quot;/g, "'").replace(/\s+/g, " ");
const alerts = (html) => [...html.matchAll(/role="alert"[^>]*>([\s\S]{0,300}?)<\/div>/g)].map((m) => text(m[1]).trim());

function check(ok, label, response) {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) {
    process.exitCode = 1;
    if (response) console.log(`     status ${response.status}${response.error ? ` (${response.error})` : ""}; komunikaty: ${JSON.stringify(alerts(response.html ?? ""))}`);
  }
}

function cleanup() {
  const users = `(select id from auth.users where email like '%@demo-%.test')`;
  // Import i alerty z kroku F5/F6: transakcje kartą 9xxx z importów kont demo i alerty na nie wskazujące.
  const txs = `(select id::text from public.fuel_transactions where import_id in (select id from public.fuel_imports where imported_by in ${users}))`;
  // R-09 z kroku 13b: alerty wskazujące użycia aut z rezerwacji kont demo.
  const usages = `(select u.id::text from public.vehicle_usages u join public.reservations r on r.id = u.reservation_id where r.user_id in ${users})`;
  const e2eAlerts = `(select id from public.alerts where closed_by in ${users} or exists (
                       select 1 from jsonb_array_elements_text(coalesce(evidence -> 'transaction_ids', '[]')) t where t in ${txs})
                       or exists (select 1 from jsonb_array_elements_text(coalesce(evidence -> 'usage_ids', '[]')) u where u in ${usages})
                       or dedupe_key like 'E2E-D054-%')`;
  // Krok 21 (D-056): rejestr eksportów „Moje dane” kont demo.
  sql(`delete from public.data_exports where user_id in ${users}`);
  // Krok 20 (D-055): sprawy kont demo z alertami, notatkami i eksportami (klucze obce do alertów i profili).
  const e2eCases = `(select id from public.cases where created_by in ${users})`;
  sql(`delete from public.case_exports where case_id in ${e2eCases} or generated_by in ${users}`);
  sql(`delete from public.case_notes where case_id in ${e2eCases} or created_by in ${users}`);
  sql(`delete from public.case_alerts where case_id in ${e2eCases} or added_by in ${users}`);
  sql(`delete from public.cases where id in ${e2eCases} or closed_by in ${users}`);
  // Krok 19 (D-054): wyjaśnienia kont demo (klucz obcy do alertu i profilu).
  sql(`delete from public.alert_explanations where alert_id in ${e2eAlerts} or user_id in ${users} or seen_by in ${users}`);
  sql(`delete from public.alert_people where alert_id in ${e2eAlerts} or user_id in ${users}`);
  sql(`delete from public.alerts where id in ${e2eAlerts}`);
  sql(`delete from public.fuel_transactions where id::text in ${txs}`);
  sql(`delete from public.fuel_import_errors where import_id in (select id from public.fuel_imports where imported_by in ${users})`);
  sql(`delete from public.fuel_imports where imported_by in ${users}`);
  sql(`delete from public.odometer_readings where usage_id in (select u.id from public.vehicle_usages u
         join public.reservations r on r.id = u.reservation_id where r.user_id in ${users})`);
  sql(`delete from public.vehicle_usages where reservation_id in (select id from public.reservations where user_id in ${users})`);
  // Tessie z kroku 13c: odczyty licznika z API zapisane w tej samej transakcji co wpis historii (ten sam now())
  // i historia synchronizacji uruchomionych przez konta demo. Przejazdy z atrapy to dane seeda (upsert bez zmian).
  sql(`delete from public.odometer_readings where source = 'tesla_api' and usage_id is null
         and created_at in (select run_at from public.sync_runs where triggered_by in ${users})`);
  sql(`delete from public.sync_runs where triggered_by in ${users}`);
  // D-043: kody QR rezerwacji kont demo (klucz obcy do rezerwacji i profili).
  sql(`delete from private.handover_tokens where reservation_id in (select id from public.reservations where user_id in ${users})
         or issued_by in ${users} or used_by in ${users}`);
  sql(`delete from public.reservations where user_id in ${users}`);
  // Krok 16: auto dodane przez admina (numer „EE …”); karty i ceny auta, potem samo auto.
  const e2eCars = `(select id from public.vehicles where plate like 'EE %' and name like 'E2E %')`;
  sql(`delete from public.fuel_cards where vehicle_id in ${e2eCars}`);
  sql(`delete from public.vehicles where id in ${e2eCars}`);
  sql(`delete from public.invitations where email like '%@demo-%.test' or invited_by in ${users} or revoked_by in ${users}`);
  sql(`delete from auth.users where email like '%@demo-%.test'`);
  sql(`delete from public.allowed_domains where domain like 'demo-%.test'`);
}

try {
  await fetch(`${APP}/login`, { signal: AbortSignal.timeout(10_000) });
} catch {
  throw new Error(`Aplikacja nie odpowiada pod ${APP}; uruchom \`pnpm dev\`.`);
}

cleanup();
sql(`insert into public.allowed_domains (domain) values ('${domain}')`);
const jan = await login(`jan@${domain}`);
const ewa = await login(`ewa@${domain}`);
const vehicles = sql(`select id, name, kind from public.vehicles where is_active order by name`);
const octavia = vehicles.find((v) => v.name === "Skoda Octavia");
const tesla = vehicles.find((v) => v.kind === "ev");
if (!octavia || !tesla) throw new Error("Brak aut z seeda; uruchom `pnpm supabase db reset`.");
// Licznik od ostatniego odczytu Octavii (seed ma odczyty z arkusza zadania, a poprzednie uruchomienia mogły dodać
// kolejne): odbiór = ostatni stan, zwrot = +90 km, cofnięty = −170 km.
const lastKm = Number(sql(`select coalesce(max(km), 0) as km from public.odometer_readings
                            where vehicle_id = '${octavia.id}' and source = 'manual' and voided_at is null`)[0].km);
const kmText = (n) => new Intl.NumberFormat("pl-PL", { useGrouping: true }).format(n).replace(/\s/g, " ");
const kmOut = Math.ceil(lastKm);

try {
  // 1. Start → formularz rezerwacji
  const home = await get(jan, "/");
  check(home.status === 307 && home.location?.endsWith("/rezerwuj"), `/ przekierowuje pracownika do /rezerwuj (${home.status})`);
  const page = await get(jan, "/rezerwuj");
  check(page.status === 200 && text(page.html).includes("Zarezerwuj auto"), "formularz rezerwacji 200", page);
  check(vehicles.every((v) => page.html.includes(v.name)), "wszystkie auta na formularzu");

  // 2. Rezerwacja „teraz” (auto, cel, Zarezerwuj)
  const booked = await submit(jan, "/rezerwuj", page.html, 'name="purpose"', {
    vehicleId: octavia.id, start: "now", duration: "2h", purpose: "Klient w Tarnowie",
  });
  check(booked.status === 303 && /\/moje\/[0-9a-f-]{36}\?zapisano=1$/.test(booked.location ?? ""), `rezerwacja „teraz” zapisana (${booked.ms} ms)`, booked);
  const resId = /\/moje\/([0-9a-f-]{36})/.exec(booked.location ?? "")?.[1];
  if (!resId) throw new Error("Bez rezerwacji dalsze kroki nie mają sensu.");

  // 3. Szczegóły → odbiór z licznikiem
  const detail = await get(jan, `/moje/${resId}?zapisano=1`);
  const dt = text(detail.html);
  check(dt.includes("Zarezerwowano.") && dt.includes("Odbiór auta") && dt.includes("Do odebrania"), "szczegóły: komunikat, formularz odbioru", detail);
  const out = await submit(jan, `/moje/${resId}`, detail.html, 'name="km"', { km: kmText(kmOut) });
  check(out.status === 303 && out.location?.endsWith("?wydano=1"), `odbiór z licznikiem ${kmText(kmOut)} (${out.ms} ms)`, out);

  const inUse = await get(jan, `/moje/${resId}`);
  const it = text(inUse.html);
  check(it.includes("W użyciu") && it.includes(`${kmText(kmOut)} km`) && it.includes("Zwrot auta") && it.includes("skróci rezerwację"),
    "w użyciu: licznik i zwrot z informacją o skróceniu", inUse);

  // 3a. Podmiana: Ewa wysyła formularz zwrotu z id rezerwacji Jana. Baza odmawia (P0002), a strona Jana dla niej to 404.
  const forged = await submit(ewa, `/moje/${resId}`, inUse.html, 'name="km"', { km: kmText(kmOut + 130) });
  check(forged.status === 404, `Ewa nie zwraca auta Jana podmienionym id (${forged.status}, ${forged.ms} ms)`, forged);
  check(sql(`select status from public.reservations where id = '${resId}'`)[0]?.status === "in_use", "rezerwacja Jana nadal w użyciu");

  // 4. Błędny licznik → komunikat bez cudzych danych, odpowiedź bez zawieszenia
  const back = await submit(jan, `/moje/${resId}`, inUse.html, 'name="km"', { km: String(kmOut - 170) });
  check(back.status === 200 && text(back.html).includes("niższy niż ostatnio zapisany"), `zwrot z cofniętym licznikiem odrzucony (${back.ms} ms)`, back);
  const bad = await submit(jan, `/moje/${resId}`, inUse.html, 'name="km"', { km: "dużo" });
  check(bad.status === 200 && text(bad.html).includes("Stan licznika: liczba km"), `licznik nie-liczba odrzucony po polsku (${bad.ms} ms)`, bad);

  // 5. Wcześniejszy zwrot
  const ret = await submit(jan, `/moje/${resId}`, inUse.html, 'name="km"', { km: kmText(kmOut + 90) });
  check(ret.status === 303 && ret.location?.endsWith("?zwrocono=1"), `zwrot ${kmText(kmOut + 90)} (${ret.ms} ms)`, ret);
  const done = await get(jan, `/moje/${resId}`);
  check(text(done.html).includes("Zwrócona") && text(done.html).includes("90 km"), "po zwrocie: status i przejechane 90 km", done);
  // Zwrot w pierwszej minucie: okres skrócony do minimum (minuta od początku), a nie do pierwotnych 2 h.
  const period = sql(`select upper(period) <= greatest(now(), lower(period) + interval '1 minute') as shortened
                        from public.reservations where id = '${resId}'`)[0];
  check(period?.shortened === true, "wcześniejszy zwrot skrócił okres w bazie");

  // 6. Kolizja: Jan rezerwuje Teslę jutro 08:00–12:00, Ewa próbuje 10:00 na 2 h
  const tomorrow = sql(`select to_char((now() at time zone 'Europe/Warsaw')::date + 1, 'YYYY-MM-DD') as d`)[0].d;
  const p2 = await get(jan, "/rezerwuj");
  const r2 = await submit(jan, "/rezerwuj", p2.html, 'name="purpose"', {
    vehicleId: tesla.id, start: "later", startDate: tomorrow, startTime: "08:00", duration: "4h", purpose: `Cel Jana ${run}`,
  });
  check(r2.status === 303, "Jan: Tesla jutro 08:00–12:00", r2);

  // 6a. D-042: mapa miejsca postoju wybranego auta; cel wymagany; kilka celów i „Inne” (trafia na wspólną listę)
  const otherPurpose = `Szkolenie e2e ${run}`;
  const pm = await get(jan, `/rezerwuj?auto=${tesla.id}`);
  check(pm.html.includes("Gdzie odebrać auto") && pm.html.includes("openstreetmap.org/export/embed.html"), "mapa miejsca postoju wybranego auta");
  const noPurpose = await submit(jan, "/rezerwuj", pm.html, 'name="purpose"', {
    vehicleId: tesla.id, start: "later", startDate: tomorrow, startTime: "14:00", duration: "2h",
  });
  check(noPurpose.status === 200 && text(noPurpose.html).includes("Wybierz cel wyjazdu"), "rezerwacja bez celu odrzucona", noPurpose);
  const multi = await submit(jan, "/rezerwuj", pm.html, 'name="purpose"', {
    vehicleId: tesla.id, start: "later", startDate: tomorrow, startTime: "14:00", duration: "2h",
    purpose: "Oddział firmy", purposeOther: "1", purposeOtherText: `  ${otherPurpose.toUpperCase()}  `,
  }, {}, [["purpose", "Klient w Tarnowie"]]);
  check(multi.status === 303, "Jan: Tesla jutro 14:00, dwa cele i „Inne”", multi);
  const saved = sql(`select purpose from public.reservations where user_id = '${jan.id}'
                      and lower(period) = ('${tomorrow}'::date + time '14:00') at time zone 'Europe/Warsaw'`)[0];
  check(saved?.purpose === `Oddział firmy, Klient w Tarnowie, ${otherPurpose.toUpperCase()}`, "cele zapisane po przecinku");
  check(sql(`select count(*)::int as n from public.reservation_purposes where lower(name) = lower('${otherPurpose}')`)[0].n === 1, "„Inne” dopisane do wspólnej listy");
  sql(`delete from public.reservation_purposes where name like 'SZKOLENIE E2E %'`);
  const pe = await get(ewa, "/rezerwuj");
  const clash = await submit(ewa, "/rezerwuj", pe.html, 'name="purpose"', {
    vehicleId: tesla.id, start: "later", startDate: tomorrow, startTime: "10:00", duration: "2h", purpose: "Urząd",
  });
  const ct = text(clash.html);
  check(clash.status === 200 && ct.includes("Auto jest zajęte w tym czasie") && ct.includes("jutro 08:00–12:00"), "kolizja: komunikat z zajętym okresem", clash);
  check(!ct.includes(`jan@${domain}`) && !ct.includes(`Cel Jana ${run}`), "kolizja: bez danych Jana (osoba, cel)");

  // 7. Zmiana czasu: godzina nieistniejąca i powtórzona
  const dst = await submit(ewa, "/rezerwuj", pe.html, 'name="purpose"', {
    vehicleId: tesla.id, start: "later", startDate: "2027-03-28", startTime: "02:30", duration: "2h", purpose: "Lotnisko",
  });
  check(text(dst.html).includes("nie istnieje 28.03"), "godzina nieistniejąca (28.03.2027 02:30) odrzucona", dst);
  const amb = await submit(ewa, "/rezerwuj", pe.html, 'name="purpose"', {
    vehicleId: tesla.id, start: "later", startDate: "2026-10-25", startTime: "02:30", duration: "2h", purpose: "Lotnisko",
  });
  check(text(amb.html).includes("występuje 25.10 dwa razy"), "godzina powtórzona (25.10.2026 02:30) odrzucona", amb);

  // 8. Zajętość: Ewa widzi zajęcie Tesli bez osoby i celu; Jan widzi „Twoja”
  const ze = text((await get(ewa, `/zajetosc?dzien=${tomorrow}`)).html);
  check(ze.includes("08:00–12:00") && !ze.includes("(Twoja)") && !ze.includes(`Cel Jana ${run}`), "zajętość dla Ewy: okres bez osoby i celu");
  const zj = text((await get(jan, `/zajetosc?dzien=${tomorrow}`)).html);
  check(zj.includes("08:00–12:00 (Twoja)"), "zajętość dla Jana: oznaczenie Twoja");

  // 9. Cudza rezerwacja przez URL
  const foreign = await get(ewa, `/moje/${resId}`);
  check(foreign.status === 404, `Ewa nie otwiera rezerwacji Jana (${foreign.status})`);

  // 10. Księgowość: bez rezerwowania
  const acc = await login(`ksiegowa@${domain}`);
  sql(`update public.user_roles set role = 'accounting' where user_id = '${acc.id}'`);
  const accHome = await get(acc, "/rezerwuj");
  check(accHome.status === 307 && accHome.location?.endsWith("/zajetosc"), "księgowość: /rezerwuj przekierowuje do zajętości");
  const accRoot = await get(acc, "/");
  check(accRoot.status === 307 && accRoot.location?.endsWith("/alerty"), "księgowość: start na alertach");
  const accZ = text((await get(acc, "/zajetosc")).html);
  check(accZ.includes("Zajętość aut") && !accZ.includes("Rezerwuj") && !accZ.includes("Moje"), "księgowość: zajętość bez przycisków rezerwacji i bez „Moje”");

  // 12. Import CSV (F5): admin wgrywa plik z błędem w linii 3 i formułą w nazwie stacji
  const admin = await login(`admin@${domain}`);
  sql(`update public.user_roles set role = 'admin' where user_id = '${admin.id}'`);

  // 12a. D-043: wydanie przez kod QR. Ewa rezerwuje Corollę „teraz”, w „Moje” pokazuje kod; admin otwiera link,
  // wpisuje licznik i wydaje auto; ponowne zeskanowanie: „Kod już użyty”. Pracownik i niezalogowany nie wydają.
  const corolla = vehicles.find((v) => v.name === "Toyota Corolla");
  const pq = await get(ewa, "/rezerwuj");
  const rq = await submit(ewa, "/rezerwuj", pq.html, 'name="purpose"', {
    vehicleId: corolla.id, start: "now", duration: "1h", purpose: "Oddział firmy",
  });
  const qrRes = /\/moje\/([0-9a-f-]{36})/.exec(rq.location ?? "")?.[1];
  check(rq.status === 303 && qrRes, "QR: Ewa rezerwuje Corollę teraz", rq);
  const qrDetail = await get(ewa, `/moje/${qrRes}`);
  check(text(qrDetail.html).includes("Pokaż kod do wydania"), "QR: przycisk kodu przy rezerwacji do odebrania", qrDetail);
  const shown = await submit(ewa, `/moje/${qrRes}`, qrDetail.html, "Pokaż kod do wydania", {});
  check(shown.status === 200 && shown.html.includes('alt="Kod QR do wydania auta"') && shown.html.includes("data:image/svg+xml;base64,"),
    `QR: kod SVG z serwera (${shown.ms} ms)`, shown);
  // Token z tej samej funkcji co przycisk (obrazka QR nie dekodujemy); nowy kod unieważnia ten z obrazka.
  const { data: qrToken, error: qrError } = await ewa.client.rpc("issue_handover_token", { p_reservation_id: qrRes });
  check(!qrError && /^[0-9a-f]{64}$/.test(qrToken ?? ""), "QR: token 64 znaki hex");
  const anonQr = await fetch(`${APP}/wydanie/${qrToken}`, { redirect: "manual" });
  check(anonQr.status === 307 && anonQr.headers.get("location")?.includes("/login"), "QR: bez logowania przekierowanie do logowania");
  const ewaQr = text((await get(ewa, `/wydanie/${qrToken}`)).html);
  check(ewaQr.includes("Ten kod skanuje administrator floty") && !ewaQr.includes("Wydaj auto"), "QR: pracownik nie wydaje auta");
  const adminQr = await get(admin, `/wydanie/${qrToken}`);
  const adminQrText = text(adminQr.html);
  check(adminQrText.includes("Do wydania") && adminQrText.includes("Toyota Corolla") && adminQrText.includes(`ewa@${domain}`) && adminQrText.includes("Wydaj auto"),
    "QR: admin widzi osobę, auto i „Wydaj auto”", adminQr);
  const noKm = await submit(admin, `/wydanie/${qrToken}`, adminQr.html, 'name="token"', { km: "" });
  check(noKm.status === 200 && text(noKm.html).includes("Podaj stan licznika"), "QR: auto spalinowe bez licznika odrzucone", noKm);
  const corollaKm = Math.ceil(Number(sql(`select coalesce(max(km), 0) as km from public.odometer_readings
                                          where vehicle_id = '${corolla.id}' and voided_at is null`)[0].km)) + 5;
  const handed = await submit(admin, `/wydanie/${qrToken}`, adminQr.html, 'name="token"', { km: String(corollaKm) });
  check(handed.status === 303 && handed.location?.endsWith(`/wydanie/${qrToken}?wydano=1`), `QR: admin wydaje auto (${handed.ms} ms)`, handed);
  check(text((await get(admin, `/wydanie/${qrToken}?wydano=1`)).html).includes("Auto wydane"), "QR: komunikat „Auto wydane”");
  const qrDb = sql(`select r.status, u.checked_out_by from public.reservations r join public.vehicle_usages u on u.reservation_id = r.id
                     where r.id = '${qrRes}'`)[0];
  check(qrDb?.status === "in_use" && qrDb?.checked_out_by === admin.id, "QR: rezerwacja wydana, wydał admin");
  check(text((await get(admin, `/wydanie/${qrToken}`)).html).includes("Kod już użyty"), "QR: ponowne zeskanowanie: „Kod już użyty”");
  check(text((await get(admin, `/wydanie/${"0".repeat(64)}`)).html).includes("Kod jest nieważny"), "QR: nieznany kod: „Kod jest nieważny”");
  const card = String(9000 + Math.floor(Math.random() * 999));
  const when = new Date(Date.now() - 26 * 3_600_000);
  const iso = `${when.toISOString().slice(0, 16)}:00Z`;
  const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit" }).format(when);
  const csv =
    "﻿data_czas;nr_rejestracyjny;karta_ostatnie_4;stacja;litry;kwota_pln;podpis\r\n" +
    `${iso};RZ 2345B;${card};Orlen, Rzeszów;30,00;180,00;Demo\r\n` +
    `${iso};RZ 2345B;${card};Orlen, Rzeszów;-5,00;10,00;Demo\r\n` +
    `${iso.replace(/:00Z$/, ":30Z")};RZ 2345B;${card};"=HYPERLINK(""http://zly.example"";""Shell"")";20,00;120,00;Demo\r\n`;
  const imp = await get(admin, "/import");
  check(imp.status === 200 && text(imp.html).includes("Import transakcji paliwowych"), "admin: ekran importu", imp);
  const up = await submit(admin, "/import", imp.html, 'name="file"', {}, { file: { name: `e2e-${run}.csv`, content: csv } });
  const ut = text(up.html);
  check(up.status === 200 && ut.includes("Raport importu") && /Nowe 2 Już były 0 Odrzucone 1/.test(ut), `import: 2 nowe, 1 odrzucony (${up.ms} ms)`, up);
  check(ut.includes("Linia Błąd 3 litry"), "import: błąd z numerem linii 3", up);
  const rulesRan = /Reguły: \d+ now/.test(ut);
  check(rulesRan, "import: reguły uruchomione, nowe alerty", up);
  if (!rulesRan && ut.includes("reguł nie uruchomiono")) {
    // E-1: reguły i Tessie zapisują kluczem secret serwera. Gdy serwer dev ma klucz innego stosu (np. produkcyjny
    // albo sprzed `supabase stop`), import przechodzi (sesja użytkownika), a reguły nie.
    console.log(
      "     Wskazówka: serwer aplikacji ma prawdopodobnie SUPABASE_SECRET_KEY innego stosu niż lokalny. Porównaj z\n" +
        "     `pnpm supabase status -o env` (SECRET_KEY) w .env.local i uruchom ponownie `TESSIE_MODE=mock pnpm dev`.",
    );
  }
  const again = await submit(admin, "/import", imp.html, 'name="file"', {}, { file: { name: `e2e-${run}.csv`, content: csv } });
  const at2 = text(again.html);
  check(/Nowe 0 Już były 2 Odrzucone 1/.test(at2) && at2.includes("Ten plik był już wgrany"), "import drugi raz: 0 nowych, komunikat o ponownym pliku", again);

  // 13. Alerty (F6): R-08 (karta spoza systemu) dla Corolli, zamknięcie z komentarzem
  const al = await get(admin, "/alerty");
  check(al.status === 200 && text(al.html).includes("Karta paliwowa niezgodna z autem") && text(al.html).includes("Uruchom reguły"), "admin: lista alertów z R-08 i przyciskiem reguł", al);
  const alertId = sql(`select a.id from public.alerts a join public.fuel_transactions t on a.evidence -> 'transaction_ids' ? t.id::text
                        where a.rule_code = 'R-08' and t.card_last4 = '${card}' order by a.created_at limit 1`)[0]?.id;
  const ad = await get(admin, `/alerty/${alertId}`);
  const adt = text(ad.html);
  check(ad.status === 200 && adt.includes("Dane źródłowe") && adt.includes(`…${card}`) && adt.includes("Powiązanie nie oznacza sprawstwa"), "szczegóły alertu: dane źródłowe i zastrzeżenie", ad);
  const short = await submit(admin, `/alerty/${alertId}`, ad.html, 'name="comment"', { comment: "ok" });
  check(short.status === 200 && text(short.html).includes("co najmniej 10 znaków"), "zamknięcie z za krótkim komentarzem odrzucone", short);
  const closed = await submit(admin, `/alerty/${alertId}`, ad.html, 'name="comment"', { comment: `Karta testowa e2e ${run}, wyjaśnione.` });
  check(closed.status === 303 && closed.location?.endsWith("?zamknieto=1"), "zamknięcie z komentarzem", closed);
  const after = text((await get(admin, `/alerty/${alertId}`)).html);
  check(after.includes("Zamknięty") && after.includes(`Karta testowa e2e ${run}`) && after.includes("Historia"), "alert zamknięty: komentarz i historia");
  const rerun = await submit(admin, "/alerty", al.html, "Uruchom reguły", {});
  check(rerun.status === 303 && rerun.location?.endsWith("/alerty?nowe=0"), "ponowne uruchomienie reguł: 0 nowych", rerun);

  // 13b. R-09 (D-034): Fabia wydana Janowi 3 dni temu na 2 h, bez zwrotu. Admin wpisuje zwrot za Jana na ekranie
  // „Auta wydane”; zwrot uruchamia reguły w tle (after), alert R-09 wskazuje admina jako powiązanego.
  const fabia = vehicles.find((v) => v.name === "Skoda Fabia");
  const lateRes = crypto.randomUUID();
  const lateUsage = crypto.randomUUID();
  const fabiaKm = Math.ceil(Number(sql(`select coalesce(max(km), 0) as km from public.odometer_readings
                                         where vehicle_id = '${fabia.id}' and voided_at is null`)[0].km)) + 10;
  sql(`insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at) values
         ('${lateRes}', '${fabia.id}', '${jan.id}', tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '2 hours', '[)'),
          'Klient e2e', 'in_use', now() - interval '4 days')`);
  sql(`insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by) values
         ('${lateUsage}', '${lateRes}', now() - interval '3 days', '${jan.id}')`);
  sql(`insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by) values
         ('${fabia.id}', '${lateUsage}', now() - interval '3 days', ${fabiaKm}, 'manual', '${jan.id}')`);
  const zw = await get(admin, "/zwroty");
  const zwt = text(zw.html);
  check(zw.status === 200 && zwt.includes("Auta wydane") && zwt.includes("Skoda Fabia") && zwt.includes("Po czasie"), "admin: ekran aut wydanych, Fabia po czasie", zw);
  const reason = `Auto na parkingu od piątku, kluczyki w recepcji (e2e ${run}).`;
  const shortReason = await submit(admin, "/zwroty", zw.html, `value="${lateRes}"`, { km: String(fabiaKm + 120), reason: "krótko" });
  check(shortReason.status === 200 && text(shortReason.html).includes("co najmniej 10 znaków"), "zwrot przez admina: za krótki powód odrzucony", shortReason);
  const adminBack = await submit(admin, "/zwroty", zw.html, `value="${lateRes}"`, { km: String(fabiaKm + 120), reason });
  check(adminBack.status === 303 && adminBack.location?.endsWith("/zwroty?zwrocono=1"), `zwrot przez admina zapisany (${adminBack.ms} ms)`, adminBack);
  check(sql(`select checked_in_by from public.vehicle_usages where id = '${lateUsage}'`)[0]?.checked_in_by === admin.id, "zwrot: autor zwrotu = admin");
  let r09 = [];
  for (let i = 0; i < 40 && r09.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    r09 = sql(`select id from public.alerts where rule_code = 'R-09' and evidence -> 'usage_ids' ? '${lateUsage}'`);
  }
  check(r09.length === 1, "zwrot przez admina uruchomił reguły: jeden alert R-09");
  const r09page = await get(admin, `/alerty/${r09[0]?.id}`);
  const r09t = text(r09page.html);
  check(
    r09page.status === 200 && r09t.includes("Zwrot auta po czasie albo wpisany przez inną osobę") && r09t.includes("Wydanie i zwrot auta") &&
      r09t.includes(reason) && r09t.includes("Ten alert dotyczy Ciebie."),
    "R-09: szczegóły z wydaniem i zwrotem, powodem; admin powiązany nie zamknie sam",
    r09page,
  );
  check((await get(jan, "/zwroty")).status === 307, "pracownik: /zwroty przekierowuje");

  // 13c. Tessie (F7): „Synchronizuj teraz” z atrapą (wymaga TESSIE_MODE=mock w `pnpm dev`). Atrapa ma dane
  // zadania z identyfikatorami seeda: zero nowych przejazdów, osiem znanych, licznik 13 118 km. Cron bez sekretu: 401.
  const ts = await get(admin, "/tessie");
  check(ts.status === 200 && text(ts.html).includes("Synchronizuj teraz"), "admin: ekran Tessie z przyciskiem", ts);
  const synced = await submit(admin, "/tessie", ts.html, "Synchronizuj teraz", {});
  check(synced.status === 303 && /\/tessie\?zsynchronizowano=1&alerty=\d+$/.test(synced.location ?? ""), `Tessie: synchronizacja ręczna (${synced.ms} ms)`, synced);
  const lastRun = sql(`select trigger, status, drives_new, drives_existing, charges_existing, odometer_km::float as km
                         from public.sync_runs where triggered_by = '${admin.id}' order by run_at desc limit 1`)[0];
  check(lastRun?.trigger === "manual" && lastRun.status === "ok" && lastRun.drives_new === 0 && lastRun.drives_existing === 8 &&
        lastRun.charges_existing === 2 && lastRun.km === 13118, `Tessie: upsert po external_id, licznik 13 118 km (${JSON.stringify(lastRun)})`);
  check(sql(`select count(*)::int as n from public.tesla_drives`)[0].n === 8, "Tessie: bez duplikatów przejazdów");
  const tsAfter = text((await get(admin, "/tessie")).html);
  check(tsAfter.includes("Zakończona") && tsAfter.includes("znane 8") && tsAfter.includes("13 118 km"), "Tessie: historia na ekranie");
  check((await get(jan, "/tessie")).status === 307 && (await get(acc, "/tessie")).status === 307, "pracownik i księgowość: /tessie przekierowuje");
  const cronNoAuth = await fetch(`${APP}/api/cron/tessie-sync`);
  const cronBad = await fetch(`${APP}/api/cron/tessie-sync`, { headers: { authorization: "Bearer zly-sekret-e2e-0000000" } });
  check(cronNoAuth.status === 401 && cronBad.status === 401, `cron: bez sekretu i ze złym sekretem 401 (${cronNoAuth.status}, ${cronBad.status})`);
  if (process.env.E2E_CRON_SECRET) {
    const cronFrom = sql(`select now()::text as started`)[0].started;
    const cron = await fetch(`${APP}/api/cron/tessie-sync`, { headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` }, signal: AbortSignal.timeout(60_000) });
    const body = await cron.json().catch(() => ({}));
    check(cron.status === 200 && body.ok === true && body.drives_new === 0, `cron: z sekretem synchronizuje (${cron.status} ${JSON.stringify(body)})`);
    // Wpis crona nie ma autora, więc cleanup() go nie znajdzie: usuwamy go tutaj (licznik był już zapisany wyżej).
    sql(`delete from public.sync_runs where trigger = 'cron' and triggered_by is null and run_at >= '${cronFrom}'::timestamptz`);
  }
  const mockNoAuth = await fetch(`${APP}/api/mock/tessie/5YJ3E7EA1PF000777/drives`);
  check(mockNoAuth.status === 401, `atrapa Tessie: bez nagłówka Bearer 401 (${mockNoAuth.status})`);

  // 13d. Użytkownicy i zaproszenia (F8): zaproszenie z rolą (np. konto rekrutera), duplikat odrzucony, unieważnienie,
  // zmiana roli i wyłączenie konta innej osoby. Przyjęcie zaproszenia przy logowaniu sprawdza pgTAP (hook).
  const us = await get(admin, "/uzytkownicy");
  const ust = text(us.html);
  check(us.status === 200 && ust.includes("Zaproś osobę") && ust.includes(domain), "admin: ekran użytkowników z domeną", us);
  const invitee = `rekruter-${run}@demo-inv-${run}.test`;
  const inv = await submit(admin, "/uzytkownicy", us.html, "Zaproś", { email: ` ${invitee.toUpperCase()} `, role: "accounting", days: "14" });
  check(inv.status === 303 && inv.location?.endsWith("/uzytkownicy?zaproszono=1"), "zaproszenie z rolą zapisane", inv);
  const invRow = sql(`select id, role, invited_by, (expires_at - created_at) > interval '13 days' as long from public.invitations where email = '${invitee}'`)[0];
  check(invRow?.role === "accounting" && invRow.invited_by === admin.id && invRow.long, "zaproszenie: adres znormalizowany, rola, autor, ważność 14 dni");
  const dup = await submit(admin, "/uzytkownicy", us.html, "Zaproś", { email: invitee, role: "admin", days: "7" });
  check(dup.status === 200 && text(dup.html).includes("ważne zaproszenie"), "drugie zaproszenie na ten sam adres odrzucone", dup);
  const badMail = await submit(admin, "/uzytkownicy", us.html, "Zaproś", { email: "nie-adres", role: "employee", days: "7" });
  check(badMail.status === 200 && text(badMail.html).includes("Nieprawidłowy adres"), "zaproszenie: zły adres odrzucony", badMail);
  const us2 = await get(admin, "/uzytkownicy");
  check(text(us2.html).includes(invitee), "zaproszenie na liście ważnych");
  const rev = await submit(admin, "/uzytkownicy", us2.html, `value="${invRow?.id}"`, {});
  check(rev.status === 303 && sql(`select revoked_by from public.invitations where id = '${invRow?.id}'`)[0]?.revoked_by === admin.id, "zaproszenie unieważnione przez admina", rev);
  const piotr = await login(`piotr@${domain}`);
  const us3 = await get(admin, "/uzytkownicy");
  const roleForm = [...us3.html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(`value="${piotr.id}"`) && f.includes("Zmień rolę"));
  check(Boolean(roleForm), "konto innej osoby z formularzem roli");
  const setAcc = await submit(admin, "/uzytkownicy", roleForm ?? "", "Zmień rolę", { role: "accounting" });
  check(setAcc.status === 303 && sql(`select role from public.user_roles where user_id = '${piotr.id}'`)[0]?.role === "accounting", "rola zmieniona na księgowość", setAcc);
  check((await get(piotr, "/alerty")).status === 200, "nowa rola działa od razu (piotr widzi alerty)");
  const us4 = await get(admin, "/uzytkownicy");
  const offForm = [...us4.html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(`value="${piotr.id}"`) && f.includes("Wyłącz konto"));
  const off = await submit(admin, "/uzytkownicy", offForm ?? "", "Wyłącz konto", {});
  check(off.status === 303 && sql(`select is_active from public.profiles where id = '${piotr.id}'`)[0]?.is_active === false, "konto wyłączone", off);
  check(text((await get(piotr, "/zajetosc")).html).includes("Brak dostępu"), "wyłączone konto: brak dostępu mimo ważnej sesji");
  const selfForms = [...us4.html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => f.includes(`value="${admin.id}"`));
  check(selfForms.length === 0, "własne konto bez formularzy roli i wyłączenia");
  check((await get(jan, "/uzytkownicy")).status === 307 && (await get(acc, "/uzytkownicy")).status === 307, "pracownik i księgowość: /uzytkownicy przekierowuje");

  // 14. Księgowość: alerty bez zamykania, raporty i eksport odporny na formuły
  const accA = await get(acc, `/alerty/${alertId}`);
  const accAt = text(accA.html);
  check(accA.status === 200 && !accAt.includes("Zamknij alert") && !accAt.includes("Uruchom reguły") && !accAt.includes("Historia"), "księgowość: alert bez zamykania i dziennika");
  const accR = await get(acc, `/raporty?miesiac=${month}`);
  check(accR.status === 200 && text(accR.html).includes("Pobierz wszystko") && !text(accR.html).includes("Import transakcji"), "księgowość: raporty (zamknięcie okresu) bez importu", accR);
  // F-7: paczka ZIP za okres i zakładka kosztów z tym samym okresem.
  const pack = await fetch(`${APP}/raporty/eksport?rodzaj=paczka&miesiac=${month}`, { headers: { cookie: acc.cookie } });
  const packBytes = new Uint8Array(await pack.arrayBuffer());
  check(
    pack.status === 200 && pack.headers.get("content-type") === "application/zip" && packBytes[0] === 0x50 && packBytes[1] === 0x4b &&
      new TextDecoder().decode(packBytes).includes(`transakcje-${month}-01-`),
    "eksport: paczka ZIP za okres",
  );
  const accCosts = await get(acc, `/raporty?miesiac=${month}&zakladka=koszty`);
  check(accCosts.status === 200 && text(accCosts.html).includes("cena z dnia wydania"), "księgowość: zakładka kosztów", accCosts);
  const exp = await fetch(`${APP}/raporty/eksport?rodzaj=transakcje&miesiac=${month}`, { headers: { cookie: acc.cookie } });
  // Bajty, nie text(): dekoder Response zdejmuje BOM.
  const bytes = new Uint8Array(await exp.arrayBuffer());
  const body = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  check(exp.status === 200 && exp.headers.get("content-type")?.startsWith("text/csv") && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, "eksport: CSV z BOM");
  check(body.includes(`"'=HYPERLINK(""http://zly.example"";""Shell"")"`) && body.includes(";30,00;180,00;"), "eksport: formuła zneutralizowana, liczby z przecinkiem");
  const accImp = await get(acc, "/import");
  check(accImp.status === 307, "księgowość: brak ekranu importu");
  check((await get(acc, "/zwroty")).status === 307, "księgowość: brak ekranu zwrotów");

  // 15. Pracownik: bez alertów, raportów i eksportu
  check((await get(jan, "/alerty")).status === 307 && (await get(jan, "/raporty")).status === 307, "pracownik: /alerty i /raporty przekierowują");
  const janExp = await fetch(`${APP}/raporty/eksport?rodzaj=alerty&miesiac=${month}`, { headers: { cookie: jan.cookie } });
  check(janExp.status === 403, `pracownik: eksport odrzucony (${janExp.status})`);
  for (const rodzaj of ["paczka", "koszty"]) {
    const r = await fetch(`${APP}/raporty/eksport?rodzaj=${rodzaj}&miesiac=${month}`, { headers: { cookie: jan.cookie } });
    check(r.status === 403, `pracownik: eksport ${rodzaj} odrzucony (${r.status})`);
  }

  // 16. Admin (analiza stanu: F-2, F-3, F-6, ulepszenia 1, 3, 4, 8; D-046–D-049): nowe auto ze zdjęciem bez EXIF,
  // karta, miejsce postoju, cena od dnia, wyłączenie zablokowane rezerwacją Jana, przeniesienie jej na inne auto
  // z powodem, anulowanie, wyłączenie; ukrycie celu; naklejka QR; kod QR wygasły i zablokowany; powrót po logowaniu.
  const carPlate = `EE ${run.slice(-5).toUpperCase()}`;
  const carName = `E2E Fabia ${run}`;
  const gpsJpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe1, 0x00, 0x1a]), Buffer.from("Exif\0\0GPS 50.0412 Pixel9", "latin1"),
    Buffer.from([0xff, 0xdb, 0x00, 0x07, 0, 1, 2, 3, 4]),
    Buffer.from([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0xab, 0xcd, 0xff, 0xd9]),
  ]);
  const newCarPage = await get(admin, "/auta/nowe");
  const created = await submit(admin, "/auta/nowe", newCarPage.html, 'name="plate"', {
    plate: carPlate.toLowerCase(), name: carName, bodyType: "hatchback", kind: "ice", consumption: "5,4", price: "6,10", tank: "45",
  }, { photo: { name: "auto.jpg", type: "image/jpeg", content: gpsJpeg } });
  const carId = /\/auta\/([0-9a-f-]{36})\?zapisano=1$/.exec(created.location ?? "")?.[1];
  check(created.status === 303 && Boolean(carId), "auta: nowe auto ze zdjęciem zapisane", created);
  const photoPath = sql(`select photo_path from public.vehicles where id = '${carId}'`)[0]?.photo_path;
  const photo = photoPath ? await admin.client.storage.from("vehicle-photos").download(photoPath) : { error: "brak" };
  const photoBytes = photo.data ? Buffer.from(await photo.data.arrayBuffer()) : Buffer.alloc(0);
  check(photoBytes.length > 0 && !photoBytes.includes("Exif") && !photoBytes.includes("50.0412"), "auta: zdjęcie w buckecie bez EXIF i współrzędnych");
  check(sql(`select count(*)::int as n from public.vehicle_prices where vehicle_id = '${carId}'`)[0]?.n === 1, "auta: cena nowego auta w historii cen");
  const carList = await get(admin, "/auta");
  check(text(carList.html).includes(carName) && /niekompletne/.test(text(carList.html)), "auta: nowe auto bez karty i postoju „niekompletne”", carList);

  let car = await get(admin, `/auta/${carId}`);
  const cardAdd = await submit(admin, `/auta/${carId}`, car.html, 'name="last4"', { last4: "8123" });
  check(cardAdd.status === 200 && sql(`select count(*)::int as n from public.fuel_cards where vehicle_id = '${carId}' and last4 = '8123' and is_active`)[0]?.n === 1, "auta: karta paliwowa dodana", cardAdd);
  const parking = await submit(admin, `/auta/${carId}`, car.html, 'name="location"', {
    label: "Parking e2e", location: "https://www.openstreetmap.org/?mlat=50.041187&mlon=21.999121#map=18/50.04/21.99",
  });
  const park = sql(`select parking_lat::text as lat, parking_label as label from public.vehicles where id = '${carId}'`)[0];
  check(parking.status === 200 && park?.lat === "50.041187" && park?.label === "Parking e2e", "auta: miejsce postoju z linku OSM", parking);
  const yesterday = sql(`select to_char((now() at time zone 'Europe/Warsaw')::date - 1, 'YYYY-MM-DD') as d`)[0].d;
  const price = await submit(admin, `/auta/${carId}`, car.html, 'name="validFrom"', { price: "5,95", validFrom: yesterday });
  check(price.status === 200 && sql(`select count(*)::int as n from public.vehicle_prices where vehicle_id = '${carId}'`)[0]?.n === 2, "auta: cena od wczoraj w historii", price);
  const carItem = [...(await get(admin, "/auta")).html.matchAll(/<li[^>]*>[\s\S]*?<\/li>/g)].map((m) => m[0]).find((li) => li.includes(carName)) ?? "";
  check(carItem !== "" && !carItem.includes("niekompletne"), "auta: po karcie i postoju bez „niekompletne”");

  // Jan rezerwuje nowe auto na jutro; wyłączenie auta zablokowane (FG031) z listą rezerwacji.
  const janCarForm = await get(jan, `/rezerwuj?auto=${carId}`);
  const janCar = await submit(jan, "/rezerwuj", janCarForm.html, 'name="purpose"', {
    vehicleId: carId, start: "later", startDate: tomorrow, startTime: "15:00", duration: "2h", purpose: "Klient w Tarnowie",
  });
  const janCarRes = /\/moje\/([0-9a-f-]{36})/.exec(janCar.location ?? "")?.[1];
  check(janCar.status === 303 && Boolean(janCarRes), "Jan: rezerwacja nowego auta na jutro", janCar);
  car = await get(admin, `/auta/${carId}`);
  check(/Aktywne rezerwacje \(\s*1\s*\)/.test(text(car.html)) && car.html.includes(`/rezerwacje/${janCarRes}`), "auta: lista rezerwacji blokujących wyłączenie", car);
  const blocked = await submit(admin, `/auta/${carId}`, car.html, "Wyłącz auto", {});
  check(blocked.status === 200 && text(blocked.html).includes("Przenieś albo anuluj"), "auta: wyłączenie z przyszłą rezerwacją odrzucone (FG031)", blocked);

  // /rezerwacje: lista z filtrem auta, przeniesienie na Octavię z powodem (D-048), komunikat dla Jana.
  const resList = await get(admin, `/rezerwacje?auto=${carId}`);
  check(resList.status === 200 && resList.html.includes(`/rezerwacje/${janCarRes}`), "rezerwacje: lista admina z filtrem auta", resList);
  const resPage = await get(admin, `/rezerwacje/${janCarRes}`);
  const moveReason = `Auto e2e w serwisie ${run}`;
  const badMove = await submit(admin, `/rezerwacje/${janCarRes}`, resPage.html, 'name="vehicleId"', {
    vehicleId: octavia.id, startDate: tomorrow, startTime: "15:00", endDate: tomorrow, endTime: "17:00", reason: "krótko",
  });
  check(badMove.status === 200 && text(badMove.html).includes("co najmniej 10 znaków"), "rezerwacje: przeniesienie bez powodu odrzucone", badMove);
  const moved = await submit(admin, `/rezerwacje/${janCarRes}`, resPage.html, 'name="vehicleId"', {
    vehicleId: octavia.id, startDate: tomorrow, startTime: "15:00", endDate: tomorrow, endTime: "17:00", reason: moveReason,
  });
  const movedRow = sql(`select vehicle_id, correction_reason, corrected_by from public.reservations where id = '${janCarRes}'`)[0];
  check(moved.status === 303 && movedRow?.vehicle_id === octavia.id && movedRow.correction_reason === moveReason && movedRow.corrected_by === admin.id,
    "rezerwacje: admin przenosi rezerwację Jana na inne auto z powodem", moved);
  check(text((await get(jan, `/moje/${janCarRes}`)).html).includes(moveReason), "Jan widzi powód zmiany w „Moje”");
  const resPage2 = await get(admin, `/rezerwacje/${janCarRes}`);
  const cancelled = await submit(admin, `/rezerwacje/${janCarRes}`, resPage2.html, "Anuluj rezerwację", { reason: "Jan na zwolnieniu lekarskim" });
  check(cancelled.status === 303 && sql(`select status from public.reservations where id = '${janCarRes}'`)[0]?.status === "cancelled", "rezerwacje: admin anuluje z powodem", cancelled);
  check((await get(jan, "/rezerwacje")).status === 307 && (await get(acc, `/rezerwacje/${janCarRes}`)).status === 307, "pracownik i księgowość: /rezerwacje przekierowuje");
  car = await get(admin, `/auta/${carId}`);
  const off2 = await submit(admin, `/auta/${carId}`, car.html, "Wyłącz auto", {});
  check(off2.status === 303 && sql(`select is_active from public.vehicles where id = '${carId}'`)[0]?.is_active === false, "auta: wyłączenie po przeniesieniu rezerwacji", off2);

  // /cele: admin ukrywa cel dopisany przez Jana; znika z formularza.
  const hiddenPurpose = `Cel do ukrycia ${run}`;
  const purposeId = psql(`insert into public.reservation_purposes (name) values ('${hiddenPurpose}') returning id`).split("\n")[0];
  const cele = await get(admin, "/cele");
  const hideForm = [...cele.html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).find((f) => f.includes(`value="${purposeId}"`) && f.includes('name="hidden"'));
  const hidden = await submit(admin, "/cele", hideForm ?? "", 'name="hidden"', {});
  check(Boolean(purposeId) && hidden.status < 400 && sql(`select hidden_at is not null as h from public.reservation_purposes where id = '${purposeId}'`)[0]?.h === true, "cele: admin ukrywa cel", hidden);
  check(!text((await get(jan, "/rezerwuj")).html).includes(hiddenPurpose), "cele: ukryty cel znika z formularza");
  sql(`delete from public.reservation_purposes where id = '${purposeId}'`);

  // Naklejka QR (ulepszenie 8) i powrót po logowaniu (D-046).
  const sticker = await get(admin, `/auta/${octavia.id}/naklejka`);
  check(sticker.status === 200 && sticker.html.includes("data:image/svg+xml;base64,") && text(sticker.html).includes("Drukuj"), "naklejka: strona do druku z kodem QR", sticker);
  const scan = await get(jan, `/auto/${octavia.id}`);
  check(scan.status === 307 && scan.location?.endsWith(`/rezerwuj?auto=${octavia.id}`), `naklejka: bez rezerwacji formularz z tym autem (${scan.location})`);
  const scanAcc = await get(acc, `/auto/${octavia.id}`);
  check(scanAcc.status === 307 && scanAcc.location?.endsWith("/zajetosc"), "naklejka: księgowość do zajętości");
  const scanAnon = await fetch(`${APP}/auto/${octavia.id}`, { redirect: "manual" });
  check(scanAnon.status === 307 && scanAnon.headers.get("location")?.endsWith(`/login?next=${encodeURIComponent(`/auto/${octavia.id}`)}`), "bez sesji: logowanie z powrotem na stronę naklejki");

  // Kod QR wygasły (15 min) i zablokowany (konto wyłączone po pokazaniu kodu), D-046.
  // Rezerwacja „teraz” wstawiona przez właściciela bazy (bez progów formularza); Tesla jest wtedy wolna.
  const ewaNow = psql(`insert into public.reservations (vehicle_id, user_id, period, purpose)
                       values ('${tesla.id}', '${ewa.id}', tstzrange(now() - interval '5 minutes', now() + interval '2 hours', '[)'), 'QR e2e')
                       returning id`).split("\n")[0];
  const { data: ewaToken } = await ewa.client.rpc("issue_handover_token", { p_reservation_id: ewaNow });
  sql(`update private.handover_tokens set issued_at = now() - interval '16 minutes' where reservation_id = '${ewaNow}'`);
  check(text((await get(admin, `/wydanie/${ewaToken}`)).html).includes("Kod wygasł"), "QR: kod sprzed 16 minut „Kod wygasł”");
  const { data: ewaToken2 } = await ewa.client.rpc("issue_handover_token", { p_reservation_id: ewaNow });
  sql(`update public.profiles set is_active = false where id = '${ewa.id}'`);
  check(text((await get(admin, `/wydanie/${ewaToken2}`)).html).includes("Tej osobie nie można wydać auta"), "QR: wyłączone konto „nie można wydać auta”");
  sql(`update public.profiles set is_active = true where id = '${ewa.id}'`);
  // Zdjęcie auta e2e: Storage nie pozwala kasować obiektów SQL-em, więc przez API (admin).
  if (photoPath) await admin.client.storage.from("vehicle-photos").remove([photoPath]);

  // 11. Bez logowania
  const anon = await fetch(`${APP}/rezerwuj`, { redirect: "manual" });
  check(anon.status === 307 && anon.headers.get("location")?.includes("/login"), "bez sesji: przekierowanie do logowania");
  // 17. Etap 2 (D-051, D-052): wersja reguły w szczególe alertu; progi reguły na historii: podgląd niczego nie
  // zapisuje, zapis wymaga komentarza (pełny zapis wersji w pgTAP: wersje są niezmienne i nie da się ich sprzątnąć).
  const anyAlert = sql("select id from public.alerts order by created_at limit 1")[0]?.id;
  if (anyAlert) {
    const alertPage = text((await get(admin, `/alerty/${anyAlert}`)).html);
    check(/wersja 1/.test(alertPage) && alertPage.includes("progi w chwili utworzenia alertu") || alertPage.includes("bez progów liczbowych"),
      "alert: wersja reguły i progi w szczególe");
  }
  const rulesList = await get(admin, "/administracja/reguly");
  check(rulesList.status === 200 && text(rulesList.html).includes("Luka licznika między użyciami"), "reguły: lista z aktywnymi progami");
  const versionsBefore = Number(sql("select count(*)::int as n from public.rule_versions")[0]?.n);
  const preview = await get(admin, "/administracja/reguly/R-04?podglad=1&od=2026-10&do=2026-12&p_gap_tolerance_km=400");
  const previewText = text(preview.html);
  check(preview.status === 200 && /1 przy obecnych progach/.test(previewText) && /0 przy nowych progach/.test(previewText) && previewText.includes("znika"),
    "reguły: podgląd R-04 (tolerancja 400 km): luka 330 km z danych zadania znika", preview);
  check(Number(sql("select count(*)::int as n from public.rule_versions")[0]?.n) === versionsBefore, "reguły: podgląd niczego nie zapisał");
  const tooShort = await submit(admin, "/administracja/reguly/R-04", preview.html, 'name="comment"', { comment: "krótko" });
  check(alerts(tooShort.html).some((m) => m.includes("co najmniej 10 znaków")) || tooShort.html.includes("co najmniej 10 znaków"),
    "reguły: zapis bez sensownego komentarza odrzucony", tooShort);
  check(Number(sql("select count(*)::int as n from public.rule_versions")[0]?.n) === versionsBefore, "reguły: odrzucony zapis bez nowej wersji");
  const sameParams = text((await get(admin, "/administracja/reguly/R-04?podglad=1&od=2026-11&do=2026-11&p_gap_tolerance_km=5")).html);
  check(sameParams.includes("To są progi aktywnej wersji"), "reguły: te same progi bez przycisku zapisu");
  const badPeriod = text((await get(admin, "/administracja/reguly/R-04?podglad=1&od=2025-01&do=2026-12")).html);
  check(badPeriod.includes("najwyżej 12") || badPeriod.includes("od 1 do 12"), "reguły: okres dłuższy niż 12 miesięcy odrzucony");
  for (const [who, user] of [["pracownik", jan], ["księgowość", acc]]) {
    const denied = await get(user, "/administracja/reguly/R-04?podglad=1&p_gap_tolerance_km=400");
    check(denied.status === 307 || denied.status === 303 || denied.status === 302, `reguły: ${who} bez dostępu do podglądu (przekierowanie)`, denied);
  }

  // 18. Oś czasu auta (D-053): dane zadania z listopada (luka licznika 06.11 → 09.11, tankowania poza rezerwacją),
  // admin i księgowość (bez dziennika), pracownik bez dostępu, okres najwyżej 92 dni, link z alertu.
  const octaviaId = sql("select id from public.vehicles where plate = 'RZ 1234A'")[0]?.id;
  const timeline = await get(admin, `/auta/${octaviaId}/os-czasu?od=2026-11-01&do=2026-11-30`);
  const timelineText = text(timeline.html);
  check(timeline.status === 200 && timelineText.includes("luka licznika") && /\+\s*330\s*km/.test(timelineText), "oś czasu: luka licznika 330 km (jak R-04)", timeline);
  check(timelineText.includes("poza rezerwacją") && timelineText.includes("Tankowanie kartą") && timelineText.includes("Wydanie auta"), "oś czasu: tankowania poza rezerwacją, wydania i zwroty");
  check(timeline.html.includes('value="audit"'), "oś czasu: admin może pokazać dziennik zmian");
  const accTimeline = await get(acc, `/auta/${octaviaId}/os-czasu?od=2026-11-01&do=2026-11-30&rodzaj=audit&rodzaj=fuel`);
  check(accTimeline.status === 200 && !accTimeline.html.includes('value="audit"') && text(accTimeline.html).includes("Tankowanie kartą"), "oś czasu: księgowość bez dziennika zmian", accTimeline);
  const janTimeline = await get(jan, `/auta/${octaviaId}/os-czasu`);
  check([302, 303, 307].includes(janTimeline.status), "oś czasu: pracownik bez dostępu (przekierowanie)", janTimeline);
  check(text((await get(admin, `/auta/${octaviaId}/os-czasu?od=2026-08-01&do=2026-11-30`)).html).includes("najwyżej 92 dni"), "oś czasu: okres ponad 92 dni odrzucony");
  const gapAlert = sql("select id from public.alerts where rule_code = 'R-04' limit 1")[0]?.id;
  if (gapAlert) check((await get(admin, `/alerty/${gapAlert}`)).html.includes(`/auta/${octaviaId}/os-czasu?od=2026-11-05&amp;do=2026-11-10`), "alert: link do osi czasu w jego okresie");

  // 19. Wyjaśnienia (D-054): alert z dwiema osobami powiązanymi (Jan, Ewa). Jan widzi go bez danych Ewy i bez
  // opisu źródłowego, pisze wyjaśnienie; księgowość go nie widzi; admin widzi i zamyka tylko z potwierdzeniem.
  const explained = crypto.randomUUID();
  sql(`insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key)
    values ('${explained}', 'R-02', '${fabia.id}', tstzrange(now() - interval '2 days', now() - interval '2 days' + interval '1 minute', '[)'),
            'Opis źródłowy ${run}: transakcja poza rezerwacją.', '{"transaction_ids": ["e2e-${run}"]}', 'E2E-D054-${run}')`);
  sql(`insert into public.alert_people (alert_id, user_id, basis) values
    ('${explained}', '${jan.id}', 'rezerwacja przed transakcją'), ('${explained}', '${ewa.id}', 'rezerwacja po transakcji')`);
  const janList = text((await get(jan, "/wyjasnienia")).html);
  check(janList.includes("możesz wyjaśnić") && janList.includes("Skoda Fabia"), "wyjaśnienia: Jan widzi alert ze swojego okresu");
  check(!janList.includes(`ewa@${domain}`) && !janList.includes(`Opis źródłowy ${run}`), "wyjaśnienia: bez danych Ewy i bez opisu źródłowego");
  check(text((await get(jan, "/moje")).html).includes("Możesz dodać wyjaśnienie"), "Moje: informacja o alercie do wyjaśnienia");
  const expPage = await get(jan, `/wyjasnienia/${explained}`);
  check(text(expPage.html).includes("inne osoby (1)") && !expPage.html.includes(`e2e-${run}`), "wyjaśnienie: inne osoby tylko jako liczba, bez dowodów");
  const expBody = `Tankowałem kanister do agregatu ${run}.`;
  const expSaved = await submit(jan, `/wyjasnienia/${explained}`, expPage.html, 'name="body"', { body: expBody });
  check(expSaved.status === 303 && expSaved.location?.includes("zapisano=1"), "wyjaśnienie: zapis (303)", expSaved);
  check(text((await get(jan, `/wyjasnienia/${explained}`)).html).includes(expBody), "wyjaśnienie: widoczne dla autora");
  const accAlert = await get(acc, `/alerty/${explained}`);
  check(accAlert.status === 200 && !text(accAlert.html).includes(expBody), "wyjaśnienie: księgowość go nie widzi", accAlert);
  check([302, 303, 307].includes((await get(acc, "/wyjasnienia")).status), "wyjaśnienia: księgowość bez ekranu (przekierowanie)");
  const adminAlert = await get(admin, `/alerty/${explained}`);
  check(text(adminAlert.html).includes(expBody) && text(adminAlert.html).includes("nieprzeczytane: 1") && adminAlert.html.includes('name="ack"'), "wyjaśnienie: admin widzi je z oznaczeniem i potwierdzeniem", adminAlert);
  const noAck = await submit(admin, `/alerty/${explained}`, adminAlert.html, 'name="comment"', { comment: "Rozmowa z kierowcą, kanister do agregatu." });
  check(alerts(noAck.html).some((a) => a.includes("nieprzeczytane wyjaśnienie")), "zamknięcie bez potwierdzenia odrzucone (FG033)", noAck);
  const withAck = await submit(admin, `/alerty/${explained}`, adminAlert.html, 'name="comment"', { comment: "Rozmowa z kierowcą, kanister do agregatu.", ack: "1" });
  check(withAck.status === 303 && withAck.location?.includes("zamknieto=1"), "zamknięcie z potwierdzeniem (303)", withAck);
  check(sql(`select count(*)::int as n from public.alert_explanations where alert_id = '${explained}' and seen_by = '${admin.id}'`)[0].n === 1, "zamknięcie oznacza wyjaśnienie jako przeczytane");
  const closedExp = await get(jan, `/wyjasnienia/${explained}`);
  check(text(closedExp.html).includes("Alert zamknięty") && !closedExp.html.includes('name="body"'), "wyjaśnienie: po zamknięciu bez formularza");
  check((await get(jan, `/wyjasnienia/${crypto.randomUUID()}`)).status === 404, "wyjaśnienie: cudzy lub nieistniejący alert = 404");

  // 20. Teczka sprawy (D-055): admin zakłada sprawę, dodaje alert R-04 i notatkę, pobiera PDF (POST z tej samej
  // strony), skrót pliku = skrót w bazie, weryfikacja pliku i pliku zmienionego; inne role bez dostępu.
  check([302, 303, 307].includes((await get(jan, "/sprawy")).status) && [302, 303, 307].includes((await get(acc, "/sprawy")).status), "sprawy: pracownik i księgowość bez dostępu");
  const casesPage = await get(admin, "/sprawy");
  const caseCreated = await submit(admin, "/sprawy", casesPage.html, 'name="title"', { title: `Luka licznika Octavii ${run}`, description: "Sprawdzić z kierowcą." });
  const caseId = /\/sprawy\/([0-9a-f-]{36})/.exec(caseCreated.location ?? "")?.[1];
  check(caseCreated.status === 303 && caseId, "sprawa: założona (303)", caseCreated);
  const casePage = await get(admin, `/sprawy/${caseId}`);
  const linkedAlert = await submit(admin, `/sprawy/${caseId}`, casePage.html, 'name="alertId"', { alertId: gapAlert });
  check(linkedAlert.status === 303 && linkedAlert.location?.includes("dodano=1"), "sprawa: alert R-04 dodany", linkedAlert);
  const casePage2 = await get(admin, `/sprawy/${caseId}`);
  const noted = await submit(admin, `/sprawy/${caseId}`, casePage2.html, 'name="body"', { body: `Rozmowa z kierowcą ${run}.` });
  check(noted.status === 303 && text((await get(admin, `/sprawy/${caseId}`)).html).includes(`Rozmowa z kierowcą ${run}.`), "sprawa: notatka zapisana", noted);
  check(text((await get(admin, `/alerty/${gapAlert}`)).html).includes(`Luka licznika Octavii ${run}`), "alert: link do sprawy");
  const pdfRes = await fetch(`${APP}/sprawy/${caseId}/pdf`, { method: "POST", headers: { cookie: admin.cookie, origin: APP } });
  const pdf = Buffer.from(await pdfRes.arrayBuffer());
  const pdfSha = createHash("sha256").update(pdf).digest("hex");
  check(pdfRes.status === 200 && pdfRes.headers.get("content-type") === "application/pdf" && pdf.subarray(0, 5).toString() === "%PDF-", "teczka: PDF pobrany", { status: pdfRes.status });
  check((pdfRes.headers.get("content-disposition") ?? "").startsWith("attachment") && pdfRes.headers.get("cache-control") === "no-store", "teczka: attachment, no-store");
  check(sql(`select count(*)::int as n from public.case_exports where case_id = '${caseId}' and sha256 = '${pdfSha}'`)[0].n === 1, "teczka: skrót pliku zapisany w bazie przed wydaniem");
  const evil = await fetch(`${APP}/sprawy/${caseId}/pdf`, { method: "POST", headers: { cookie: admin.cookie, origin: "https://evil.example" } });
  const janPdf = await fetch(`${APP}/sprawy/${caseId}/pdf`, { method: "POST", headers: { cookie: jan.cookie, origin: APP } });
  check(evil.status === 403 && janPdf.status === 403, "teczka: obce źródło i pracownik odrzuceni (403)");
  const verifyPage = await get(admin, "/sprawy/weryfikacja");
  const okVerify = await submit(admin, "/sprawy/weryfikacja", verifyPage.html, 'name="file"', {}, { file: { content: pdf, type: "application/pdf", name: "teczka.pdf" } });
  check(text(okVerify.html).includes("Zgodny z eksportem nr"), "weryfikacja: plik zgodny z eksportem", okVerify);
  const tampered = Buffer.concat([pdf, Buffer.from("\n%x")]);
  const badVerify = await submit(admin, "/sprawy/weryfikacja", verifyPage.html, 'name="file"', {}, { file: { content: tampered, type: "application/pdf", name: "teczka.pdf" } });
  check(text(badVerify.html).includes("Brak zgodności"), "weryfikacja: zmieniony plik niezgodny", badVerify);
  const closePage = await get(admin, `/sprawy/${caseId}`);
  const closedCase = await submit(admin, `/sprawy/${caseId}`, closePage.html, 'name="status"', {});
  check(closedCase.status === 303 && !(await get(admin, `/sprawy/${caseId}`)).html.includes('name="body"'), "sprawa: zamknięta, bez formularza notatki", closedCase);

  // 21. Moje dane (D-056): Jan pobiera JSON i ZIP ze swoimi danymi, bez danych Ewy; limit 3 na godzinę; obce
  // źródło odrzucone; link z nagłówka i z /prywatnosc.
  const myData = await get(jan, "/moje-dane");
  check(myData.status === 200 && text(myData.html).includes("Pobierz JSON") && text(myData.html).includes("Pozostało 3 z 3"), "moje dane: ekran z liczbami i limitem", myData);
  check((await get(jan, "/moje")).html.includes('href="/moje-dane"'), "moje dane: link w nagłówku");
  const exportMine = (user, format, origin = APP) => {
    const body = new FormData();
    body.append("format", format);
    return fetch(`${APP}/moje-dane/eksport`, { method: "POST", body, headers: { cookie: user.cookie, origin }, redirect: "manual" });
  };
  const mineJson = await exportMine(jan, "json");
  const mineText = await mineJson.text();
  check(mineJson.status === 200 && (mineJson.headers.get("content-disposition") ?? "").includes(".json") && mineText.includes(`jan@${domain}`) && mineText.includes(`Cel Jana ${run}`), "moje dane: JSON z danymi Jana", { status: mineJson.status });
  check(!mineText.includes(`ewa@${domain}`) && !mineText.includes(ewa.id) && !mineText.includes(admin.id), "moje dane: bez identyfikatorów i e-maili innych osób");
  const mineZip = await exportMine(jan, "csv");
  const zipBytes = Buffer.from(await mineZip.arrayBuffer());
  check(mineZip.status === 200 && zipBytes.subarray(0, 2).toString() === "PK" && zipBytes.includes(Buffer.from("rezerwacje.csv")), "moje dane: ZIP z plikami CSV", { status: mineZip.status });
  check((await exportMine(jan, "json", "https://evil.example")).status === 403, "moje dane: obce źródło odrzucone (403)");
  await (await exportMine(jan, "json")).arrayBuffer();
  const overLimit = await exportMine(jan, "json");
  check(overLimit.status === 303 && (overLimit.headers.get("location") ?? "").includes("blad=limit"), "moje dane: czwarte pobranie w godzinie = limit", { status: overLimit.status });
  check(text((await get(jan, "/moje-dane?blad=limit")).html).includes("Limit eksportów"), "moje dane: komunikat limitu");
  check(sql(`select count(*)::int as n from public.audit_log where table_name = 'data_exports' and actor_id = '${jan.id}'`)[0].n === 3, "moje dane: trzy pobrania w dzienniku zmian");

  // 22. Wykorzystanie floty (D-057): listopad 2026 ma 20 dni roboczych (21 pon.–pt. minus 11 listopada); admin
  // i księgowość widzą zakładkę i CSV, paczka ZIP zawiera plik wykorzystania; pracownik bez dostępu.
  const usePeriod = "od=2026-11-01&do=2026-11-30";
  for (const [who, user] of [["admin", admin], ["księgowość", acc]]) {
    const tab = await get(user, `/raporty?zakladka=wykorzystanie&${usePeriod}`);
    check(tab.status === 200 && text(tab.html).includes("20 dni roboczych w okresie") && text(tab.html).includes("Skoda Octavia"), `wykorzystanie: ${who} widzi zakładkę (20 dni roboczych)`, tab);
  }
  const useCsv = await fetch(`${APP}/raporty/eksport?rodzaj=wykorzystanie&${usePeriod}`, { headers: { cookie: acc.cookie } });
  const useCsvBytes = Buffer.from(await useCsv.arrayBuffer()); // text() zjada BOM, więc sprawdzamy bajty
  check(useCsv.status === 200 && useCsvBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) && useCsvBytes.toString("utf8").includes("Dni robocze z rezerwacją"), "wykorzystanie: CSV dla księgowości (BOM)", { status: useCsv.status });
  const usePack = Buffer.from(await (await fetch(`${APP}/raporty/eksport?rodzaj=paczka&${usePeriod}`, { headers: { cookie: admin.cookie } })).arrayBuffer());
  check(usePack.includes(Buffer.from("wykorzystanie-2026-11-01-2026-11-30.csv")), "wykorzystanie: plik w paczce ZIP");
  check((await fetch(`${APP}/raporty/eksport?rodzaj=wykorzystanie&${usePeriod}`, { headers: { cookie: jan.cookie } })).status === 403, "wykorzystanie: pracownik bez eksportu (403)");

  // 23. Tańsze auto (D-058): bez JS porównanie z parametrem km liczy serwer (domyślny termin), najtańsze oznaczone;
  // błędne km bez listy; formularz rezerwacji bez zmian (ścieżka ≤ 30 s).
  const cheaper = await get(jan, "/rezerwuj?km=100");
  const cheaperText = text(cheaper.html);
  check(cheaper.status === 200 && cheaperText.includes("najtańsze") && /\d+,\d{2}\s*zł/.test(cheaperText) && cheaper.html.includes("<details open"), "tańsze auto: porównanie dla 100 km bez JS", cheaper);
  check(!text((await get(jan, "/rezerwuj?km=abc")).html).includes("najtańsze"), "tańsze auto: błędne km bez porównania");
  check(!text((await get(jan, "/rezerwuj")).html).includes("najtańsze") && (await get(jan, "/rezerwuj")).html.includes("Porównaj koszt"), "tańsze auto: domyślnie zwinięte");

  // 24. Zdrowie danych (D-059): przycisk „Uruchom reguły” i import z wcześniejszych kroków zapisały uruchomienia;
  // panel pokazuje źródła ze stanem tekstem; pracownik i księgowość bez dostępu.
  check(sql(`select count(*)::int as n from public.rule_runs where trigger = 'button' and finished_at > now() - interval '1 hour'`)[0].n >= 1, "rejestr: uruchomienie reguł przyciskiem zapisane");
  check(sql(`select count(*)::int as n from public.rule_runs where trigger = 'import' and finished_at > now() - interval '1 hour'`)[0].n >= 1, "rejestr: uruchomienie po imporcie zapisane");
  const health = await get(admin, "/administracja/zdrowie");
  const healthText = text(health.html);
  check(health.status === 200 && ["Import transakcji kartą", "Reguły wykrywania", "Nocny cron", "Synchronizacja Tesli"].every((t) => healthText.includes(t)) && /w porządku|uwaga|problem|wyłączone/.test(healthText), "zdrowie danych: panel ze stanami", health);
  check([302, 303, 307].includes((await get(jan, "/administracja/zdrowie")).status) && [302, 303, 307].includes((await get(acc, "/administracja/zdrowie")).status), "zdrowie danych: pracownik i księgowość bez dostępu");

  // 25. Retencja (D-060): lokalnie wyłączona; admin widzi podgląd (tryb próbny); włączenie bez potwierdzenia
  // odrzucone przez akcję (ustawienia bez zmian); pracownik i księgowość bez dostępu. Krok niczego nie włącza.
  const retention = await get(admin, "/administracja/retencja");
  const retentionText = text(retention.html);
  check(retention.status === 200 && retentionText.includes("wyłączona") && retentionText.includes("Podgląd (tryb próbny, bez zmian)"), "retencja: ekran, domyślnie wyłączona", retention);
  const noConfirm = await submit(admin, "/administracja/retencja", retention.html, 'name="months"', { enabled: "1", months: "24", comment: "Próba włączenia bez potwierdzenia." });
  check(text(noConfirm.html).includes("nieodwracalność") && sql("select enabled from public.retention_settings")[0]?.enabled === false, "retencja: włączenie bez potwierdzenia odrzucone", noConfirm);
  check([302, 303, 307].includes((await get(jan, "/administracja/retencja")).status) && [302, 303, 307].includes((await get(acc, "/administracja/retencja")).status), "retencja: pracownik i księgowość bez dostępu");

  // Z-16 (D-036): nagłówki bezpieczeństwa na odpowiedzi serwera.
  const loginPage = await fetch(`${APP}/login`);
  check(
    loginPage.headers.get("x-frame-options") === "DENY" && (loginPage.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'") &&
      loginPage.headers.get("x-content-type-options") === "nosniff",
    "nagłówki: X-Frame-Options DENY, CSP frame-ancestors 'none', nosniff",
  );
  // RODO (D-036): informacja dla pracowników dostępna bez logowania, z linkiem z ekranu logowania.
  const privacy = await fetch(`${APP}/prywatnosc`, { redirect: "manual" });
  const privacyText = text(await privacy.text());
  check(privacy.status === 200 && privacyText.includes("Twoje prawa") && privacyText.includes("nie zapisujemy tras"), "prywatność: strona bez logowania");
  check(text(await (await fetch(`${APP}/login`)).text()).includes("Jakie dane zbiera aplikacja"), "logowanie: link do prywatności");
} finally {
  cleanup();
}
console.log(process.exitCode ? "e2e: BŁĘDY (wyżej)" : "e2e: wszystkie kroki OK");
