import "server-only";
import { siteUrl } from "@/lib/site-url";
import { parseCompanyLocation, type CompanyLocation } from "./map";
import { MOCK_COMPANY_LOCATION, MOCK_VIN, mockAllowed } from "./mock-data";

// Konfiguracja Tessie z zmiennych środowiskowych (.env.example, D-012). TESSIE_API_TOKEN otwiera auto (Z-10/Z-15):
// czytany wyłącznie tutaj (server-only), nigdy w logach ani komunikatach; trafia tylko do nagłówka Authorization
// zapytań do api.tessie.com.
//
// TESSIE_MODE:
// - mock: atrapa pod /api/mock/tessie tej samej aplikacji, dane z zadania; prawdziwy token NIE jest wysyłany;
//   zablokowana w produkcji Vercel (VERCEL_ENV=production, Z-11), także sam endpoint atrapy;
// - real: https://api.tessie.com, wymaga TESSIE_API_TOKEN i TESSIE_VIN;
// - brak albo inna wartość: synchronizacja wyłączona (bez cichego przejścia na atrapę w produkcji).

export const TESSIE_API_URL = "https://api.tessie.com";
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

export type TessieConfig = {
  mode: "mock" | "real";
  baseUrl: string;
  token: string;
  vin: string;
  company: CompanyLocation | null;
};

export function tessieConfig(): TessieConfig | null {
  const mode = process.env.TESSIE_MODE;
  const vinEnv = process.env.TESSIE_VIN?.trim() || undefined;
  if (vinEnv !== undefined && !VIN.test(vinEnv)) return null;

  if (mode === "mock") {
    // Z-11: atrapa nie działa w produkcji (dane fikcyjne trafiłyby do prawdziwej bazy i wywołały alerty).
    if (!mockAllowed()) return null;
    return {
      mode,
      baseUrl: `${siteUrl()}/api/mock/tessie`,
      // Atrapa wymaga nagłówka Bearer, ale nie sprawdza wartości; prawdziwego tokenu nie wysyłamy do siebie.
      token: "mock",
      vin: vinEnv ?? MOCK_VIN,
      company: parseCompanyLocation(process.env.TESSIE_COMPANY_LOCATION) ?? MOCK_COMPANY_LOCATION,
    };
  }
  if (mode === "real") {
    const token = process.env.TESSIE_API_TOKEN?.trim();
    if (!token || !vinEnv) return null;
    return {
      mode,
      baseUrl: TESSIE_API_URL,
      token,
      vin: vinEnv,
      company: parseCompanyLocation(process.env.TESSIE_COMPANY_LOCATION),
    };
  }
  return null;
}
