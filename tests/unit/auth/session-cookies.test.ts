import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Cookies sesji i weryfikatora PKCE: HttpOnly zawsze, Secure przy https (przegląd F2-2b, D2).
// Domyślne opcje @supabase/ssr to httpOnly: false, więc XSS mógłby odczytać refresh token z document.cookie.

type SetCall = { name: string; value: string; options: Record<string, unknown> };
const cookieWrites: SetCall[] = [];

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [],
    set: (name: string, value: string, options: Record<string, unknown>) => {
      cookieWrites.push({ name, value, options });
    },
  }),
}));

// Prawdziwy createServerClient, opakowany, żeby test proxy mógł odczytać przekazane opcje.
vi.mock("@supabase/ssr", async (importOriginal) => {
  const original = await importOriginal<typeof import("@supabase/ssr")>();
  return { ...original, createServerClient: vi.fn(original.createServerClient) };
});

const ssr = await import("@supabase/ssr");
const { createClient } = await import("@/lib/supabase/server");
const { updateSession } = await import("@/lib/supabase/proxy");

describe("opcje cookies sesji", () => {
  beforeEach(() => {
    cookieWrites.length = 0;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  });

  it.each([
    ["http://127.0.0.1:3000", false],
    ["https://fleet.example", true],
  ])("klient serwerowy: weryfikator PKCE jest HttpOnly (%s, secure=%s)", async (site, secure) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", site);
    const supabase = await createClient();
    // signInWithOAuth tylko buduje adres i zapisuje weryfikator PKCE; nie łączy się z siecią.
    await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${site}/auth/callback` } });

    const verifier = cookieWrites.find((c) => c.name.endsWith("-code-verifier"));
    expect(verifier, "weryfikator PKCE zapisany w cookie").toBeDefined();
    expect(verifier?.options).toMatchObject({ httpOnly: true, secure, sameSite: "lax", path: "/" });
  });

  it("proxy: odświeżone cookies sesji są HttpOnly", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://fleet.example");
    const createServerClient = vi.mocked(ssr.createServerClient);
    createServerClient.mockClear();
    await updateSession(new NextRequest("https://fleet.example/"));
    const options = createServerClient.mock.calls[0]?.[2] as { cookieOptions?: Record<string, unknown> } | undefined;
    expect(options?.cookieOptions).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  });
});
