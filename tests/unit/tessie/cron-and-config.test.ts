import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Autoryzacja crona (Z-11, .claude/rules/app.md) i konfiguracja Tessie (Z-10, Z-11): testy próbujące obejścia.
// server-only i synchronizacja podstawione: test sprawdza tylko decyzję o dostępie i konfigurację.

vi.mock("server-only", () => ({}));
const runTessieSync = vi.fn();
vi.mock("@/lib/tessie/run", () => ({ runTessieSync: (...args: unknown[]) => runTessieSync(...args) }));
const pingDatabase = vi.fn();
vi.mock("@/lib/supabase/keepalive", () => ({ pingDatabase: (...args: unknown[]) => pingDatabase(...args) }));
const runRetentionCron = vi.fn();
vi.mock("@/lib/retention/run", () => ({ runRetentionCron: (...args: unknown[]) => runRetentionCron(...args) }));

const SECRET = "a".repeat(32);

beforeEach(() => {
  pingDatabase.mockReset();
  pingDatabase.mockResolvedValue(true);
  runTessieSync.mockReset();
  runTessieSync.mockResolvedValue({ ok: true, run: { drives_new: 0, charges_new: 0, odometer_status: "unchanged" }, alertsNew: 0 });
  runRetentionCron.mockReset();
  runRetentionCron.mockResolvedValue({ status: "disabled" });
});
afterEach(() => vi.unstubAllEnvs());

async function cron(authorization?: string) {
  const { GET } = await import("@/app/api/cron/tessie-sync/route");
  const headers: Record<string, string> = authorization === undefined ? {} : { authorization };
  return GET(new Request("http://app/api/cron/tessie-sync", { headers }));
}

describe("cron: Bearer CRON_SECRET", () => {
  it("poprawny sekret: synchronizacja", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const res = await cron(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(runTessieSync).toHaveBeenCalledWith({ trigger: "cron" });
  });

  it.each([
    ["bez nagłówka", undefined],
    ["zły sekret", `Bearer ${"b".repeat(32)}`],
    ["sekret bez Bearer", SECRET],
    ["małe bearer", `bearer ${SECRET}`],
    ["sekret z dopiskiem", `Bearer ${SECRET}x`],
    ["prefiks sekretu", `Bearer ${SECRET.slice(0, 31)}`],
  ])("%s: 401 bez synchronizacji", async (_label, header) => {
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await cron(header)).status).toBe(401);
    expect(runTessieSync).not.toHaveBeenCalled();
  });

  it.each([
    ["brak CRON_SECRET", undefined, "Bearer undefined"],
    ["pusty CRON_SECRET", "", "Bearer "],
    ["pusty CRON_SECRET, dowolny token", "", "Bearer x"],
    ["za krótki CRON_SECRET", "krotki", "Bearer krotki"],
  ])("%s: każde żądanie 401", async (_label, secret, header) => {
    if (secret === undefined) vi.stubEnv("CRON_SECRET", undefined as unknown as string);
    else vi.stubEnv("CRON_SECRET", secret);
    expect((await cron(header)).status).toBe(401);
    expect(runTessieSync).not.toHaveBeenCalled();
  });
});

describe("cron: podtrzymanie projektu Supabase (lekkie zapytanie do bazy)", () => {
  it("Tessie wyłączone: zapytanie do bazy i 200, synchronizacja pominięta", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    runTessieSync.mockResolvedValue({ ok: false, reason: "not_configured" });
    const res = await cron(`Bearer ${SECRET}`);
    expect(pingDatabase).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, database: true, tessie: "disabled" });
  });

  it("Tessie włączone: zapytanie do bazy też jest", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    await cron(`Bearer ${SECRET}`);
    expect(pingDatabase).toHaveBeenCalledTimes(1);
    expect(runTessieSync).toHaveBeenCalledTimes(1);
  });

  it("baza nie odpowiada: 503", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    pingDatabase.mockResolvedValue(false);
    runTessieSync.mockResolvedValue({ ok: false, reason: "not_configured" });
    expect((await cron(`Bearer ${SECRET}`)).status).toBe(503);
  });

  it("bez sekretu: ani zapytania do bazy, ani synchronizacji", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    expect((await cron()).status).toBe(401);
    expect(pingDatabase).not.toHaveBeenCalled();
  });
});

describe("konfiguracja Tessie", () => {
  async function config() {
    const { tessieConfig } = await import("@/lib/tessie/config");
    return tessieConfig();
  }

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://127.0.0.1:3000");
    vi.stubEnv("TESSIE_API_TOKEN", "prawdziwy-token-tessie");
    vi.stubEnv("TESSIE_VIN", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("TESSIE_COMPANY_LOCATION", "");
    vi.stubEnv("TESSIE_ODOMETER_UNIT", "");
  });

  it("mock: atrapa tej aplikacji, prawdziwy token NIE jest wysyłany", async () => {
    vi.stubEnv("TESSIE_MODE", "mock");
    const c = await config();
    // Atrapa podaje licznik w milach (jak zakłada D-012), więc domyślnie mi.
    expect(c).toMatchObject({ mode: "mock", baseUrl: "http://127.0.0.1:3000/api/mock/tessie", token: "mock", vin: "5YJ3E7EA1PF000777", odometerUnit: "mi" });
    expect(JSON.stringify(c)).not.toContain("prawdziwy-token-tessie");
  });

  it("mock w produkcji Vercel: wyłączone (Z-11)", async () => {
    vi.stubEnv("TESSIE_MODE", "mock");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await config()).toBeNull();
  });

  it("real: api.tessie.com z tokenem, VIN-em i jednostką licznika; bez nich wyłączone", async () => {
    vi.stubEnv("TESSIE_MODE", "real");
    expect(await config()).toBeNull();
    vi.stubEnv("TESSIE_VIN", "5YJ3E7EA1PF000123");
    // Bez TESSIE_ODOMETER_UNIT: wyłączone (jednostka /state niepotwierdzona, przegląd F7, M3).
    expect(await config()).toBeNull();
    vi.stubEnv("TESSIE_ODOMETER_UNIT", "mile");
    expect(await config()).toBeNull();
    vi.stubEnv("TESSIE_ODOMETER_UNIT", "km");
    expect(await config()).toMatchObject({ mode: "real", baseUrl: "https://api.tessie.com", token: "prawdziwy-token-tessie", company: null, odometerUnit: "km" });
    vi.stubEnv("TESSIE_API_TOKEN", "");
    expect(await config()).toBeNull();
  });

  it("brak trybu, nieznany tryb albo zły VIN: wyłączone", async () => {
    vi.stubEnv("TESSIE_MODE", "");
    expect(await config()).toBeNull();
    vi.stubEnv("TESSIE_MODE", "live");
    expect(await config()).toBeNull();
    vi.stubEnv("TESSIE_MODE", "real");
    vi.stubEnv("TESSIE_VIN", "../../admin");
    expect(await config()).toBeNull();
  });
});

describe("cron: retencja (D-060)", () => {
  it("wyłączona: cron działa, retencja „disabled”", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    const res = await cron(`Bearer ${SECRET}`);
    expect(runRetentionCron).toHaveBeenCalledTimes(1);
    expect(await res.json()).toMatchObject({ ok: true, retention: "disabled", retention_rows: 0 });
  });

  it("nieudana: ok = false, bez szczegółów", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    runRetentionCron.mockResolvedValue({ status: "failed", code: "XX000" });
    const body = await (await cron(`Bearer ${SECRET}`)).json();
    expect(body).toMatchObject({ ok: false, retention: "failed" });
    expect(JSON.stringify(body)).not.toContain("XX000");
  });

  it("bez sekretu retencja się nie uruchamia", async () => {
    vi.stubEnv("CRON_SECRET", SECRET);
    await cron("Bearer zly");
    expect(runRetentionCron).not.toHaveBeenCalled();
  });
});
