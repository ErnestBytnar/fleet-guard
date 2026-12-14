import { describe, expect, it } from "vitest";
import { invitationState } from "@/lib/admin/users";

const now = new Date("2026-12-14T12:00:00Z");
const later = new Date("2026-12-20T12:00:00Z");
const earlier = new Date("2026-12-10T12:00:00Z");

describe("invitationState", () => {
  it("ważne: nieużyte, nieunieważnione, przed wygaśnięciem", () => {
    expect(invitationState({ used_at: null, revoked_at: null, expires_at: later }, now)).toBe("open");
  });
  it("wygasłe w chwili expires_at (jak hook: ważne, gdy expires_at > now())", () => {
    expect(invitationState({ used_at: null, revoked_at: null, expires_at: now }, now)).toBe("expired");
    expect(invitationState({ used_at: null, revoked_at: null, expires_at: earlier }, now)).toBe("expired");
  });
  it("wykorzystane i unieważnione mają pierwszeństwo przed datą", () => {
    expect(invitationState({ used_at: earlier, revoked_at: null, expires_at: later }, now)).toBe("used");
    expect(invitationState({ used_at: null, revoked_at: earlier, expires_at: earlier }, now)).toBe("revoked");
  });
});
