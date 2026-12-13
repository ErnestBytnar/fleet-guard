// W3 (D-026), część produkcyjna: ustawienia Auth widziane z internetu, tylko wartości publiczne.
// Uruchomienie: pnpm check:prod-auth --url https://<ref>.supabase.co --key sb_publishable_... \
//   [--site https://<app>] [--google-client-id <id klienta fleet-guard-prod>]
// Bez --site (aplikacja jeszcze niewdrożona) sprawdzenia aplikacji są POMINIĘTE, a nie zaliczone.
// Bez sekretów: klucz publishable i tak jest w przeglądarce. Hooka, flagi, site_url i listy przekierowań publiczne API
// nie pokazuje: flaga i uprawnienia to scripts/prod-db-checks.sql, hook to logowanie kontem bez zaproszenia,
// site_url i przekierowania to panel (SECURITY.md, „Konfiguracja produkcji poza repozytorium”).

import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    key: { type: "string" },
    site: { type: "string" },
    "google-client-id": { type: "string" },
  },
});

function origin(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Brak --${name}.`);
  const url = new URL(value);
  // http tylko dla 127.0.0.1: przebieg na lokalnym stosie pokazuje, że skrypt wykrywa złą konfigurację.
  const httpsOrLocal = url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1");
  if (!httpsOrLocal || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`--${name} ma być samym adresem https bez ścieżki, jest: ${value}`);
  }
  return url.origin;
}

const supabaseUrl = origin("url", values.url);
const siteUrl = values.site === undefined ? null : origin("site", values.site);
const key = values.key;
if (!key?.startsWith("sb_publishable_")) throw new Error("--key ma być kluczem publishable (sb_publishable_...).");

let failures = 0;

// Błąd sieci to niezaliczone sprawdzenie, a nie przerwanie skryptu.
async function request(url: string | URL, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    return new Response(null, { status: 599, statusText: (error as Error).message });
  }
}
function check(ok: boolean, label: string, detail = ""): void {
  if (!ok) failures += 1;
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${detail ? `  (${detail})` : ""}`);
}

// 1. Tylko Google, rejestracja włączona (zaproszenia jej wymagają), bez e-maila, telefonu i kont anonimowych.
const settingsResponse = await request(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: key } });
const settings = (await settingsResponse.json().catch(() => ({}))) as {
  external?: Record<string, boolean>;
  disable_signup?: boolean;
  saml_enabled?: boolean;
  mailer_autoconfirm?: boolean;
};
const external = settings.external ?? {};
const enabled = Object.entries(external).filter(([, on]) => on).map(([name]) => name);
check(settingsResponse.ok, "GET /auth/v1/settings", `HTTP ${settingsResponse.status}`);
check(enabled.length === 1 && enabled[0] === "google", "włączony wyłącznie provider google", `włączone: ${enabled.join(", ") || "brak"}`);
check(settings.disable_signup === false, "rejestracja nowych kont włączona (pierwsze logowanie z zaproszenia)");
check(settings.saml_enabled === false, "SSO SAML wyłączone", `saml_enabled=${String(settings.saml_enabled)}`);
// Ma znaczenie tylko przy ponownym włączeniu e-maila: wtedy konto bez potwierdzenia adresu nie powinno powstać od razu.
check(settings.mailer_autoconfirm === false, "e-mail bez autopotwierdzania", `mailer_autoconfirm=${String(settings.mailer_autoconfirm)}`);

// 1b. Schemat private nie jest wystawiony przez Data API (tam są hook i flaga rejestracji).
const privateSchema = await request(`${supabaseUrl}/rest/v1/auth_settings?select=*`, {
  headers: { apikey: key, "accept-profile": "private" },
});
const privateBody = (await privateSchema.json().catch(() => ({}))) as { code?: string };
check(
  privateSchema.status === 406 && privateBody.code === "PGRST106",
  "Data API odrzuca schemat private (PGRST106)",
  `HTTP ${privateSchema.status}, ${privateBody.code ?? "bez code"}`,
);

// 2. Rejestracja e-mailem odrzucona przez Auth, zanim dotrze do hooka. Adres w domenie zarezerwowanej (RFC 2606).
const probeEmail = `w3-probe-${randomUUID().slice(0, 8)}@example.com`;
const signup = await request(`${supabaseUrl}/auth/v1/signup`, {
  method: "POST",
  headers: { apikey: key, "content-type": "application/json" },
  body: JSON.stringify({ email: probeEmail, password: `W3-${randomUUID()}` }),
});
const signupBody = (await signup.json().catch(() => ({}))) as { error_code?: string };
if (signup.ok) {
  console.log(`!!!! Utworzono konto ${probeEmail} w produkcji: wyłącz provider e-mail i usuń to konto.`);
}
check(
  !signup.ok && signupBody.error_code === "email_provider_disabled",
  "POST /auth/v1/signup (e-mail) odrzucony: email_provider_disabled",
  `HTTP ${signup.status}, ${signupBody.error_code ?? "bez error_code"}`,
);

// 3. Start logowania Google: przekierowanie do Google z callbackiem tego projektu Supabase i zakresami.
const authorizeUrl = new URL(`${supabaseUrl}/auth/v1/authorize`);
authorizeUrl.searchParams.set("provider", "google");
if (siteUrl) authorizeUrl.searchParams.set("redirect_to", `${siteUrl}/auth/callback`);
const authorize = await request(authorizeUrl, { headers: { apikey: key }, redirect: "manual" });
const location = authorize.headers.get("location");
const google = location ? new URL(location) : null;
const scopes = google?.searchParams.get("scope")?.split(" ") ?? [];
check(
  authorize.status === 302 && google?.host === "accounts.google.com",
  "GET /auth/v1/authorize?provider=google przekierowuje do Google",
  `HTTP ${authorize.status}, ${google?.host ?? "brak Location"}`,
);
check(
  google?.searchParams.get("redirect_uri") === `${supabaseUrl}/auth/v1/callback`,
  "redirect_uri = callback tego projektu Supabase",
  google?.searchParams.get("redirect_uri") ?? "brak",
);
check(scopes.includes("email") && scopes.includes("profile"), "zakresy Google zawierają email i profile", scopes.join(" "));
const clientId = google?.searchParams.get("client_id") ?? "brak";
const expectedClientId = values["google-client-id"];
if (expectedClientId) {
  check(clientId === expectedClientId, "client_id Google = klient fleet-guard-prod", clientId);
} else {
  console.log(`POMINIĘTE client_id Google (brak --google-client-id; jest: ${clientId})`);
}

// 4. Aplikacja odpowiada pod adresem produkcyjnym.
if (siteUrl) {
  const login = await request(`${siteUrl}/login`, { redirect: "manual" });
  check(login.status === 200, `GET ${siteUrl}/login`, `HTTP ${login.status}`);
} else {
  console.log("POMINIĘTE GET <aplikacja>/login (brak --site)");
}

console.log(failures === 0 ? "\nWszystkie sprawdzenia OK." : `\nNiezaliczone: ${failures}.`);
process.exitCode = failures === 0 ? 0 : 1;
