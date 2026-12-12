import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const exchangeCodeForSession = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession } }),
}));

const { GET } = await import("@/app/auth/callback/route");

const SITE = "http://127.0.0.1:3000";

function callback(query: string, host = "127.0.0.1:3000") {
  return GET(new NextRequest(`http://${host}/auth/callback${query}`, { headers: { "x-forwarded-host": "evil.example" } }));
}

describe("GET /auth/callback", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    exchangeCodeForSession.mockReset().mockResolvedValue({ error: null });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("wymienia kod na sesję i wraca pod `next`", async () => {
    const res = await callback("?code=abc&next=%2Falerts%3Fid%3D7");
    expect(exchangeCodeForSession).toHaveBeenCalledWith("abc");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${SITE}/alerts?id=7`);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("bez `next` wraca na stronę główną", async () => {
    const res = await callback("?code=abc");
    expect(res.headers.get("location")).toBe(`${SITE}/`);
  });

  it.each(["//evil.example", "/\\evil.example", "https://evil.example"])(
    "nie przekierowuje poza aplikację (next=%s)",
    async (next) => {
      const res = await callback(`?code=abc&next=${encodeURIComponent(next)}`);
      expect(res.headers.get("location")).toBe(`${SITE}/`);
    },
  );

  it("adres powrotu bierze z NEXT_PUBLIC_SITE_URL, nie z Host ani X-Forwarded-Host", async () => {
    const res = await callback("?code=abc", "evil.example");
    expect(res.headers.get("location")).toBe(`${SITE}/`);
  });

  it("odmowa hooka (access_denied) daje stały kod, bez przepisywania error_description", async () => {
    // Parametry jak przy prawdziwej odmowie hooka (D-027, wyniki): error_code pusty, opis = komunikat hooka.
    const description = encodeURIComponent("Zadzwoń pod 123 456 789, aby odzyskać dostęp");
    const res = await callback(`?error=access_denied&error_code=&error_description=${description}`);
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(`${SITE}/login?error=denied`);
  });

  it.each(["server_error", "temporarily_unavailable", "invalid_request", "ACCESS_DENIED"])(
    "inny błąd (%s) to błąd techniczny, nie odmowa dostępu",
    async (error) => {
      const res = await callback(`?error=${error}&error_description=x`);
      expect(exchangeCodeForSession).not.toHaveBeenCalled();
      expect(res.headers.get("location")).toBe(`${SITE}/login?error=failed`);
    },
  );

  it("odmowa ma pierwszeństwo przed kodem", async () => {
    const res = await callback("?error=access_denied&code=abc");
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(`${SITE}/login?error=denied`);
  });

  it.each([
    ["brak kodu", ""],
    ["pusty kod", "?code="],
    ["zbyt długi kod", `?code=${"a".repeat(513)}`],
  ])("%s daje błąd techniczny bez wymiany", async (_name, query) => {
    const res = await callback(query);
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(`${SITE}/login?error=failed`);
  });

  it("nieudana wymiana kodu daje błąd techniczny", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: { code: "bad_code_verifier", message: "x" } });
    const res = await callback("?code=abc&next=%2Falerts");
    expect(res.headers.get("location")).toBe(`${SITE}/login?error=failed`);
  });
});
