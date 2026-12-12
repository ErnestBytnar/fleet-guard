// Publiczne ustawienia Supabase (D-011): adres projektu i klucz publishable. Oba trafiają do przeglądarki,
// więc nie są sekretami; klucz secret istnieje wyłącznie w lib/supabase/admin.ts.
// Odwołania są dosłowne (process.env.NEXT_PUBLIC_…), bo tylko takie Next wstawia przy budowaniu.
export function supabaseEnv(): { url: string; publishableKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error("Brak NEXT_PUBLIC_SUPABASE_URL albo NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (zob. .env.example).");
  }
  return { url, publishableKey };
}
