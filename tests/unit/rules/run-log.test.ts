import { describe, expect, it } from "vitest";
import { errorCodeOf } from "@/lib/rules/run-log";

describe("kod błędu do rejestru uruchomień (D-059)", () => {
  it("kod PostgREST, nazwa klasy albo unknown; nigdy treść komunikatu", () => {
    expect(errorCodeOf({ code: "PGRST301", message: "dane Jana" })).toBe("PGRST301");
    expect(errorCodeOf(new TypeError("alert Jana Kowalskiego"))).toBe("TypeError");
    expect(errorCodeOf({ code: "zły kod z treścią" })).toBe("unknown");
    expect(errorCodeOf("tekst")).toBe("unknown");
  });
});
