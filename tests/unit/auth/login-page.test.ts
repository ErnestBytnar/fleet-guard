import { beforeEach, describe, expect, it, vi } from "vitest";

// Strona /login przekierowuje zalogowanego użytkownika pod `next` z adresu: drugie, obok callbacku, miejsce,
// w którym regresja dałaby otwarte przekierowanie (przegląd F2-2b, D3).

const getClaims = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims } }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { default: LoginPage } = await import("@/app/login/page");

function open(query: Record<string, string>) {
  return LoginPage({ searchParams: Promise.resolve(query) });
}

describe("strona /login dla zalogowanego użytkownika", () => {
  beforeEach(() => {
    getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: "u1", email: "jan@firma.pl" } }, error: null });
  });

  it("przekierowuje pod bezpieczne `next`", async () => {
    await expect(open({ next: "/alerts" })).rejects.toThrow("REDIRECT /alerts");
  });

  it.each(["//evil.example", "/\\evil.example", "https://evil.example", "/\t/evil.example"])(
    "nie przekierowuje poza aplikację (next=%s)",
    async (next) => {
      await expect(open({ next })).rejects.toThrow(/^REDIRECT \/$/);
    },
  );

  it("niezalogowany widzi stronę logowania (bez przekierowania)", async () => {
    getClaims.mockResolvedValue({ data: null, error: null });
    await expect(open({ next: "//evil.example" })).resolves.toBeDefined();
  });
});
