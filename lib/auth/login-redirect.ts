import { safeNextPath } from "./safe-next-path";

// Powrót po logowaniu (D-046): proxy zapisuje w nagłówku żądania ścieżkę strony, a getViewer przekierowuje
// niezalogowanego na /login?next=<ścieżka>. Wartość nagłówka może podrobić klient (proxy ją nadpisuje, ale matcher
// może pominąć ścieżkę), więc zawsze przechodzi przez safeNextPath.
export const PATH_HEADER = "x-fleet-guard-path";

export function loginRedirectPath(path: string | null | undefined): string {
  const next = safeNextPath(path);
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}
