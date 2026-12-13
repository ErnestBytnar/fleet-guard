// Test e2e ekranów bez przeglądarki (`pnpm test:e2e`): prawdziwa sesja lokalnego użytkownika w cookies (@supabase/ssr)
// i wysyłka formularzy tak, jak robi to przeglądarka bez JS (progressive enhancement Server Actions). Sprawdza
// rezerwację, odbiór i zwrot z licznikiem, podmianę id, kolizję, zmianę czasu, zajętość, księgowość i brak sesji.
//
// Wymaga: `pnpm supabase start` (seed z autami) i `pnpm dev` (http://127.0.0.1:3000).
// Wyłącznie LOKALNY stos: API musi być pod 127.0.0.1, a SQL idzie przez psql w kontenerze lokalnej bazy
// (`docker exec`), nie przez `supabase db query`. Skrypt zakłada konta `*@demo-*.test` i usuwa je na początku
// i na końcu. Klucza publishable z `supabase status` nie wypisuje.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const APP = "http://127.0.0.1:3000";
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
  return { id: data.user.id, cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; ") };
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

async function submit(user, path, html, marker, values) {
  const fields = formFields(html, marker);
  for (const [k, v] of Object.entries(values)) fields.append(k, v);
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
  sql(`delete from public.odometer_readings where usage_id in (select u.id from public.vehicle_usages u
         join public.reservations r on r.id = u.reservation_id where r.user_id in ${users})`);
  sql(`delete from public.vehicle_usages where reservation_id in (select id from public.reservations where user_id in ${users})`);
  sql(`delete from public.reservations where user_id in ${users}`);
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

  // 10. Księgowość: tylko zajętość, bez rezerwowania
  const acc = await login(`ksiegowa@${domain}`);
  sql(`update public.user_roles set role = 'accounting' where user_id = '${acc.id}'`);
  const accHome = await get(acc, "/rezerwuj");
  check(accHome.status === 307 && accHome.location?.endsWith("/zajetosc"), "księgowość: /rezerwuj przekierowuje do zajętości");
  const accZ = text((await get(acc, "/zajetosc")).html);
  check(accZ.includes("Zajętość aut") && !accZ.includes("Rezerwuj") && !accZ.includes("Moje"), "księgowość: zajętość bez przycisków rezerwacji i bez „Moje”");

  // 11. Bez logowania
  const anon = await fetch(`${APP}/rezerwuj`, { redirect: "manual" });
  check(anon.status === 307 && anon.headers.get("location")?.includes("/login"), "bez sesji: przekierowanie do logowania");
} finally {
  cleanup();
}
console.log(process.exitCode ? "e2e: BŁĘDY (wyżej)" : "e2e: wszystkie kroki OK");
