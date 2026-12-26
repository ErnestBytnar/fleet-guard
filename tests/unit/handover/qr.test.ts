import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { HandoverToken, handoverQrDataUrl, handoverUrl } = await import("@/lib/handover/qr");
const { vehicleStickerQrDataUrl, vehicleStickerUrl } = await import("@/lib/vehicles/sticker");

// Kody QR (D-043, ulepszenie 8; F-6): link z adresu aplikacji, obraz SVG jako data URL (bez wstawiania HTML).
const TOKEN = "a".repeat(64);
const CAR = "10000000-0000-4000-8000-000000000003";

afterEach(() => vi.unstubAllEnvs());

describe("kody QR", () => {
  it("token: dokładnie 64 znaki hex, małe litery", () => {
    expect(HandoverToken.safeParse(TOKEN).success).toBe(true);
    for (const bad of ["A".repeat(64), "a".repeat(63), "a".repeat(65), `${"a".repeat(63)}/`]) expect(HandoverToken.safeParse(bad).success).toBe(false);
  });

  it("linki z adresu aplikacji (NEXT_PUBLIC_SITE_URL)", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://flota.example");
    expect(handoverUrl(TOKEN)).toBe(`https://flota.example/wydanie/${TOKEN}`);
    expect(vehicleStickerUrl(CAR)).toBe(`https://flota.example/auto/${CAR}`);
  });

  it("obraz: SVG w data URL, z linkiem zakodowanym w kodzie, nie w tekście", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://flota.example");
    for (const url of [await handoverQrDataUrl(TOKEN), await vehicleStickerQrDataUrl(CAR)]) {
      expect(url.startsWith("data:image/svg+xml;base64,")).toBe(true);
      const svg = Buffer.from(url.split(",")[1]!, "base64").toString("utf8");
      expect(svg).toContain("<svg");
      expect(svg).not.toContain("flota.example");
      expect(svg).not.toMatch(/<script/i);
    }
  });
});
