import { TessieList, TessieState } from "./schemas";

// Klient HTTP Tessie: ten sam dla prawdziwego API i atrapy (D-012, TESSIE_MODE w lib/tessie/config.ts).
// - token w nagłówku Authorization (nie w adresie: adresy trafiają do logów pośredników);
// - distance_format=km przy przejazdach i ładowaniach (domyślnie Tessie zwraca mile);
// - ponawianie przy 429 (Retry-After), 5xx, przekroczeniu czasu i błędzie sieci, z wykładniczym odstępem;
//   401/403/404 nie są ponawiane;
// - błąd to krótki kod (TessieError.code), bez treści odpowiedzi, adresu i tokenu: trafia do historii i logów.
// Bez `server-only`: moduł nie czyta sekretów (token podaje lib/tessie/config.ts), więc testy jednostkowe go ładują.

export type TessieErrorCode =
  | "unauthorized"
  | "not_found"
  | "rate_limited"
  | "server_error"
  | "network"
  | "timeout"
  | "http_error"
  | "invalid_response";

export class TessieError extends Error {
  constructor(readonly code: TessieErrorCode) {
    super(`Tessie: ${code}`);
    this.name = "TessieError";
  }
}

export type TessieClientOptions = {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  maxAttempts?: number;
  timeoutMs?: number;
  // Najdłuższe czekanie przed ponowieniem; dłuższy Retry-After kończy próbę kodem rate_limited
  // (funkcja na Vercelu ma ograniczony czas, a cron i tak wróci jutro).
  maxDelayMs?: number;
  baseDelayMs?: number;
  // Termin całej synchronizacji (ms od epoki, wg `clock`): zapytanie ani ponowienie, które mogłoby skończyć się
  // po nim, nie startuje. Funkcja na Vercelu ma limit czasu; przerwana nie zapisałaby wpisu w historii.
  deadline?: number;
  clock?: () => number;
  // Największa odpowiedź (bajty); większa to invalid_response bez parsowania. Domyślnie 5 MB.
  maxBytes?: number;
};

export type TessieClient = {
  drives(vin: string, from: Date, to: Date): Promise<unknown[]>;
  charges(vin: string, from: Date, to: Date): Promise<unknown[]>;
  state(vin: string): Promise<TessieState>;
};

const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Retry-After: liczba sekund albo data HTTP. Brak albo błędny: null (wtedy odstęp wykładniczy).
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{1,6}$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}

function unixSeconds(date: Date): string {
  return String(Math.floor(date.getTime() / 1000));
}

export function createTessieClient(options: TessieClientOptions): TessieClient {
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const maxAttempts = options.maxAttempts ?? 4;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxDelayMs = options.maxDelayMs ?? 20_000;
  const baseDelayMs = options.baseDelayMs ?? 1_000;
  const clock = options.clock ?? Date.now;
  const maxBytes = options.maxBytes ?? 5_000_000;
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  async function getJson(vin: string, resource: string, params: Record<string, string>): Promise<unknown> {
    if (!VIN.test(vin)) throw new TessieError("not_found");
    const url = new URL(`${baseUrl}/${vin}/${resource}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

    let lastError: TessieErrorCode = "network";
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let retryAfterMs: number | null = null;
      const remaining = deadline - clock();
      if (remaining < 1_000) throw new TessieError(attempt === 1 ? "timeout" : lastError);
      try {
        const response = await doFetch(url, {
          method: "GET",
          headers: { Authorization: `Bearer ${options.token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
          cache: "no-store",
          redirect: "error",
        });
        if (response.ok) {
          if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
            await response.body?.cancel().catch(() => undefined);
            throw new TessieError("invalid_response");
          }
          const text = await response.text();
          if (text.length > maxBytes) throw new TessieError("invalid_response");
          try {
            return JSON.parse(text) as unknown;
          } catch {
            throw new TessieError("invalid_response");
          }
        }
        // Treść odpowiedzi z błędem nie jest potrzebna i może zawierać dane; zwalniamy połączenie.
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) throw new TessieError("unauthorized");
        if (response.status === 404) throw new TessieError("not_found");
        if (!RETRYABLE_STATUS.has(response.status)) throw new TessieError("http_error");
        lastError = response.status === 429 ? "rate_limited" : "server_error";
        retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
      } catch (error) {
        if (error instanceof TessieError) throw error;
        const name = error instanceof Error ? error.name : "";
        lastError = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
      }

      if (attempt === maxAttempts) break;
      const backoff = baseDelayMs * 2 ** (attempt - 1) + Math.floor(random() * 250);
      const delay = retryAfterMs ?? backoff;
      if (delay > maxDelayMs || clock() + delay + timeoutMs > deadline) break;
      await sleep(delay);
    }
    throw new TessieError(lastError);
  }

  async function list(vin: string, resource: "drives" | "charges", from: Date, to: Date): Promise<unknown[]> {
    const body = await getJson(vin, resource, {
      distance_format: "km",
      from: unixSeconds(from),
      to: unixSeconds(to),
      timezone: "UTC",
      format: "json",
    });
    const parsed = TessieList.safeParse(body);
    if (!parsed.success) throw new TessieError("invalid_response");
    return parsed.data.results;
  }

  return {
    drives: (vin, from, to) => list(vin, "drives", from, to),
    charges: (vin, from, to) => list(vin, "charges", from, to),
    async state(vin) {
      const parsed = TessieState.safeParse(await getJson(vin, "state", {}));
      if (!parsed.success) throw new TessieError("invalid_response");
      return parsed.data;
    },
  };
}
