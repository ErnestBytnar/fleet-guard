import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";

// Z-16 (przegląd F8, ustalenie 4, D-036): nagłówki bezpieczeństwa na każdej ścieżce. CSP bez script-src (bez nonce):
// zakaz osadzania w ramce, base-uri i object-src. Bez form-action: logowanie bez JS to POST zakończony
// przekierowaniem do Supabase i Google, a Chrome stosuje form-action także do przekierowań.

async function headersFor(source: string): Promise<Record<string, string>> {
  const rules = (await nextConfig.headers?.()) ?? [];
  const rule = rules.find((r) => r.source === source);
  return Object.fromEntries((rule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
}

describe("nagłówki bezpieczeństwa (Z-16)", () => {
  it("każda ścieżka: CSP frame-ancestors 'none', frame-src OSM, base-uri, object-src; bez form-action i script-src", async () => {
    const h = await headersFor("/:path*");
    const csp = h["content-security-policy"] ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-src https://www.openstreetmap.org;"); // tylko mapa OSM (D-042)
    expect(csp).not.toContain("form-action");
    expect(csp).not.toContain("script-src");
  });

  it("X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy", async () => {
    const h = await headersFor("/:path*");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
  });
});
