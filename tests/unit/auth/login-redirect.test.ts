import { describe, expect, it } from "vitest";
import { loginRedirectPath } from "@/lib/auth/login-redirect";

// Powrót po logowaniu (D-046): np. admin skanuje kod QR bez sesji i po zalogowaniu wraca do ekranu wydania.
describe("loginRedirectPath", () => {
  it("ścieżka strony w parametrze next", () => {
    const token = "a".repeat(64);
    expect(loginRedirectPath(`/wydanie/${token}`)).toBe(`/login?next=%2Fwydanie%2F${token}`);
    expect(loginRedirectPath("/alerty?status=open")).toBe("/login?next=%2Falerty%3Fstatus%3Dopen");
  });

  it("brak, strona główna i adresy poza aplikacją: samo /login", () => {
    for (const path of [null, undefined, "", "/", "//evil.example", "/\\evil.example", "https://evil.example/x"]) {
      expect(loginRedirectPath(path), String(path)).toBe("/login");
    }
  });
});
