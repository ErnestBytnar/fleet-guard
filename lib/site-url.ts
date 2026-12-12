import { z } from "zod";

// Adres aplikacji, pod który Supabase wraca po logowaniu (D-027 C). Bierzemy go z konfiguracji, a nie
// z nagłówków Host / X-Forwarded-Host, które w części środowisk ustawia klient.
const SiteUrl = z
  .url({ protocol: /^https?$/ })
  .transform((value) => new URL(value))
  .refine((url) => url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password, {
    message: "NEXT_PUBLIC_SITE_URL ma być samym adresem źródła, np. http://127.0.0.1:3000",
  })
  .transform((url) => url.origin);

export function siteUrl(): string {
  const parsed = SiteUrl.safeParse(process.env.NEXT_PUBLIC_SITE_URL);
  if (!parsed.success) {
    throw new Error("Brak albo błędna wartość NEXT_PUBLIC_SITE_URL (zob. .env.example).");
  }
  return parsed.data;
}
