import "server-only";
import QRCode from "qrcode";
import { z } from "zod";
import { siteUrl } from "@/lib/site-url";

// Kod QR wydania auta (D-043): link /wydanie/<token>. Token (64 znaki hex) zna tylko odpowiedź issue_handover_token;
// baza trzyma jego skrót. SVG powstaje na serwerze i trafia do przeglądarki jako obraz (data URL), bez
// dangerouslySetInnerHTML.

export const HandoverToken = z.string().regex(/^[0-9a-f]{64}$/);

export function handoverUrl(token: string): string {
  return `${siteUrl()}/wydanie/${token}`;
}

export async function handoverQrDataUrl(token: string): Promise<string> {
  // Jasne tło i ciemne moduły także w ciemnym motywie: skanery telefonów czytają tak najpewniej.
  const svg = await QRCode.toString(handoverUrl(token), {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    color: { dark: "#000000", light: "#ffffff" },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}
