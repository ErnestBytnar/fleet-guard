import { spawnSync } from "node:child_process";

// Dostęp do LOKALNEGO stosu Supabase dla testów API. Testy dopisują dane i kasują konta, więc:
// - nigdy nie przekazujemy `--remote`;
// - adres API musi być lokalny, a `db query` musi zgłosić lokalny cel (CLI wypisuje go na stderr).

const LOCAL_API_URL = "http://127.0.0.1:54321";
const LOCAL_TARGET = "Target: local stack";

function supabase(args: string[]): { stdout: string; stderr: string } {
  const result = spawnSync("pnpm", ["exec", "supabase", ...args], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(
      `supabase ${args.slice(0, 2).join(" ")} nie powiodło się (czy działa \`pnpm supabase start\`?)\n` +
        `${result.error?.message ?? ""}${result.stderr ?? ""}${result.stdout ?? ""}`,
    );
  }
  return { stdout: result.stdout, stderr: result.stderr };
}

export type LocalStack = { apiUrl: string; publishableKey: string };

export function localStack(): LocalStack {
  const { stdout } = supabase(["status", "-o", "json", "--output-format", "json"]);
  const status = JSON.parse(stdout) as { API_URL?: string; PUBLISHABLE_KEY?: string };
  if (status.API_URL !== LOCAL_API_URL || !status.PUBLISHABLE_KEY) {
    throw new Error(`Oczekiwano lokalnego API ${LOCAL_API_URL}, jest: ${String(status.API_URL)}`);
  }
  return { apiUrl: status.API_URL, publishableKey: status.PUBLISHABLE_KEY };
}

// SQL na lokalnej bazie jako właściciel (postgres). Wyłącznie wartości wygenerowane przez test.
function localQuery(query: string): string {
  const { stdout, stderr } = supabase(["db", "query", "--output-format", "json", query]);
  if (!stderr.includes(LOCAL_TARGET)) {
    throw new Error(`db query nie potwierdziło lokalnego celu; przerywam. stderr: ${stderr}`);
  }
  return stdout;
}

// Zapytanie zwracające wiersze (SELECT, ... RETURNING).
export function localSql<Row = Record<string, unknown>>(query: string): Row[] {
  return (JSON.parse(localQuery(query)) as { rows: Row[] }).rows;
}

// Polecenie bez wierszy (INSERT, DELETE); CLI zwraca wtedy sam tag, np. "INSERT 0 1".
export function localExec(statement: string): string {
  return localQuery(statement).trim();
}
