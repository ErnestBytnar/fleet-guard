import { beforeEach, describe, expect, it, vi } from "vitest";

const signInWithOAuth = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithOAuth } }),
}));

// redirect() z Next przerywa wykonanie wyjątkiem; w teście zapisujemy cel w komunikacie.
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { signInWithGoogle } = await import("@/app/auth/actions");

const SITE = "http://127.0.0.1:3000";

function form(next?: string) {
  const data = new FormData();
  if (next !== undefined) data.set("next", next);
  return data;
}

describe("signInWithGoogle", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    signInWithOAuth.mockReset().mockResolvedValue({ data: { url: "http://127.0.0.1:54321/auth/v1/authorize?x=1" }, error: null });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("startuje logowanie Google z powrotem na callback i bez `hd` (D-027 A)", async () => {
    await expect(signInWithGoogle(form("/alerts"))).rejects.toThrow("REDIRECT http://127.0.0.1:54321/auth/v1/authorize?x=1");
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: `${SITE}/auth/callback?next=%2Falerts` },
    });
  });

  it.each([undefined, "/", "//evil.example"])("bez bezpiecznego `next` callback nie dostaje parametru (next=%s)", async (next) => {
    await expect(signInWithGoogle(form(next))).rejects.toThrow("REDIRECT");
    expect(signInWithOAuth.mock.calls[0]?.[0].options.redirectTo).toBe(`${SITE}/auth/callback`);
  });

  it("błąd Supabase Auth kończy się stałym kodem błędu", async () => {
    signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { code: "validation_failed" } });
    await expect(signInWithGoogle(form())).rejects.toThrow("REDIRECT /login?error=failed");
  });
});
