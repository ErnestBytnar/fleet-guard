// Cel przekierowania po logowaniu (parametr `next`). Wartość pochodzi z adresu, więc kontroluje ją atakujący.
// Przykład z dokumentacji Supabase sprawdza tylko `startsWith('/')`, co przepuszcza `//evil.example`
// i `/\evil.example` (przeglądarka traktuje je jak adres innego hosta) oraz `/\t/evil.example`
// (przeglądarka usuwa tabulator i nową linię z adresu).

const MAX_LENGTH = 512;

// Ukośnik, po nim nie ukośnik ani backslash, dalej tylko drukowalne ASCII bez spacji i bez backslasha.
const INTERNAL_PATH = /^\/(?![/\\])[\x21-\x5b\x5d-\x7e]*$/;

// Host, którego nie da się zarejestrować (RFC 2606); służy tylko do sprawdzenia, czy adres zostaje u nas.
const PROBE_ORIGIN = "http://next-path.invalid";

export function safeNextPath(next: string | null | undefined): string {
  if (!next || next.length > MAX_LENGTH || !INTERNAL_PATH.test(next)) return "/";

  // Druga, niezależna kontrola: parser URL jak w przeglądarce musi zostawić adres u nas.
  let resolved: URL;
  try {
    resolved = new URL(next, PROBE_ORIGIN);
  } catch {
    return "/";
  }
  if (resolved.origin !== PROBE_ORIGIN) return "/";

  return next;
}
