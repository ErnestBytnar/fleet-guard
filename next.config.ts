import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // Import CSV (F5): plik do 1 MB w formularzu Server Action; domyślny limit 1 MB obejmuje też narzut
    // multipart. Właściwy limit pliku sprawdza akcja i parser (lib/csv/parse-fuel.ts).
    serverActions: { bodySizeLimit: "2mb" },
  },
};

export default nextConfig;
