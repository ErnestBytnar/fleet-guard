import "server-only";
import QRCode from "qrcode";
import { siteUrl } from "@/lib/site-url";

// Naklejka QR na aucie (ulepszenie 8): link /auto/<id> bez tokenu. Id auta nie jest tajne: link działa dopiero po
// zalogowaniu kontem firmy, a odbiór i zwrot i tak wymagają własnej rezerwacji (baza).
export function vehicleStickerUrl(vehicleId: string): string {
  return `${siteUrl()}/auto/${vehicleId}`;
}

export async function vehicleStickerQrDataUrl(vehicleId: string): Promise<string> {
  // Poziom korekcji Q: naklejka w aucie się brudzi i rysuje.
  const svg = await QRCode.toString(vehicleStickerUrl(vehicleId), {
    type: "svg",
    errorCorrectionLevel: "Q",
    margin: 2,
    color: { dark: "#000000", light: "#ffffff" },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}
