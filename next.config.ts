import type { NextConfig } from "next";

// Nagłówki bezpieczeństwa (Z-16, przegląd F8, ustalenie 4, D-036). CSP bez script-src (bez nonce, bez zmian
// w renderowaniu): zakaz osadzania w ramce (clickjacking), base-uri i object-src. Bez form-action: logowanie bez JS
// to POST zakończony przekierowaniem do Supabase i Google, a Chrome stosuje form-action także do przekierowań.
// frame-src: jedyna ramka to mapa miejsca postoju z OpenStreetMap w formularzu rezerwacji (D-042); bez tej dyrektywy
// strona mogła osadzać ramkę z dowolnego adresu.
const SECURITY_HEADERS = [
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; frame-src https://www.openstreetmap.org; base-uri 'self'; object-src 'none'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // Import CSV (F5) do 1 MB i zdjęcie auta (D-044) do 3 MB w formularzu Server Action, plus narzut multipart
    // i pól formularza. Właściwe limity sprawdzają akcje, parser CSV i bucket Storage.
    serverActions: { bodySizeLimit: "4mb" },
  },
  // Czcionki teczki PDF (D-055) czytane z dysku w funkcji serwera: dołączamy je do paczki trasy eksportu.
  outputFileTracingIncludes: { "/sprawy/[id]/pdf": ["./lib/pdf/fonts/*.ttf"] },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
