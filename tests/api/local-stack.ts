import { spawnSync } from "node:child_process";

// Dostęp do LOKALNEGO stosu Supabase dla testów API. Testy dopisują dane i kasują konta, więc:
// - SQL idzie zawsze na jawny adres lokalnej bazy (`--remote=<url>`), a nie na domyślny cel CLI, który mogłaby
//   zmienić konfiguracja albo zmienne środowiskowe;
// - adres API musi być lokalny, a `db query` musi zgłosić ten sam cel (CLI wypisuje go na stderr).
// Hasło `postgres` to publiczna wartość domyślna lokalnego stosu, jak w `pnpm test:db`.

const LOCAL_API_URL = "http://127.0.0.1:54321";
const LOCAL_DB_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const LOCAL_TARGET = "Target: custom Postgres (127.0.0.1:54322)";

function supabase(args: string[]): { stdout: string; stderr: string } {
  const result = spawnSync("pnpm", ["exec", "supabase", ...args], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    // Bez stdout: przy `status` zawiera lokalne klucze (secret, service_role, JWT secret).
    throw new Error(
      `supabase ${args.slice(0, 2).join(" ")} nie powiodło się (czy działa \`pnpm supabase start\`?)\n` +
        `${result.error?.message ?? ""}${result.stderr ?? ""}`,
    );
  }
  return { stdout: result.stdout, stderr: result.stderr };
}

// secretKey: lokalny klucz secret (service_role), tylko do testów ataku kluczem secret. Nigdy go nie wypisujemy.
export type LocalStack = { apiUrl: string; publishableKey: string; secretKey: string };

export function localStack(): LocalStack {
  const { stdout } = supabase(["status", "-o", "json", "--output-format", "json"]);
  const status = JSON.parse(stdout) as { API_URL?: string; PUBLISHABLE_KEY?: string; SECRET_KEY?: string };
  if (status.API_URL !== LOCAL_API_URL || !status.PUBLISHABLE_KEY || !status.SECRET_KEY) {
    throw new Error(`Oczekiwano lokalnego API ${LOCAL_API_URL} z kluczami, jest: ${String(status.API_URL)}`);
  }
  return { apiUrl: status.API_URL, publishableKey: status.PUBLISHABLE_KEY, secretKey: status.SECRET_KEY };
}

// SQL na lokalnej bazie jako właściciel (postgres). Wyłącznie wartości wygenerowane przez test.
function localQuery(query: string): string {
  const { stdout, stderr } = supabase(["db", "query", `--remote=${LOCAL_DB_URL}`, "--output-format", "json", query]);
  if (!stderr.includes(LOCAL_TARGET)) {
    throw new Error(`db query nie potwierdziło lokalnego celu; przerywam. stderr: ${stderr}`);
  }
  return stdout;
}

// Zapytanie zwracające wiersze (SELECT, ... RETURNING).
// Kształt wyniku zależy od środowiska: gdy CLI wykryje agenta AI (np. AI_AGENT, CLAUDECODE), owija wiersze
// w { boundary, rows }; w CI i w zwykłym terminalu zwraca gołą tablicę. Przyjmujemy oba, inny kształt to błąd.
export function localSql<Row = Record<string, unknown>>(query: string): Row[] {
  const parsed: unknown = JSON.parse(localQuery(query));
  if (Array.isArray(parsed)) return parsed as Row[];
  const rows = (parsed as { rows?: unknown } | null)?.rows;
  if (Array.isArray(rows)) return rows as Row[];
  throw new Error("db query zwróciło nieoczekiwany format JSON (oczekiwano tablicy albo { rows })");
}

// Polecenie bez wierszy (INSERT, DELETE); CLI zwraca wtedy sam tag, np. "INSERT 0 1".
export function localExec(statement: string): string {
  return localQuery(statement).trim();
}
