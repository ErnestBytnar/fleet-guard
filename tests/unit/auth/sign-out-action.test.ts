import { describe, expect, it, vi } from "vitest";

const signOut = vi.fn().mockResolvedValue({ error: null });
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signOut } }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const actions = await import("@/app/auth/actions");

describe("signOut", () => {
  it("wylogowuje tylko bieżące urządzenie i wraca na /login", async () => {
    await expect(actions.signOut()).rejects.toThrow("REDIRECT /login");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
