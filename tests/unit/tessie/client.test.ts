import { describe, expect, it } from "vitest";
import { createTessieClient, parseRetryAfter, TessieError } from "@/lib/tessie/client";

// Klient HTTP Tessie (D-012): parametry zapytań, token w nagłówku, ponawianie przy 429 i 5xx, brak ponawiania
// przy 401/404, kody błędów bez tokenu i treści odpowiedzi.

const VIN = "5YJ3E7EA1PF000777";
const TOKEN = "tajny-token-tessie-123";
const FROM = new Date("2026-10-01T00:00:00Z");
const TO = new Date("2026-12-01T00:00:00Z");

type Call = { url: URL; headers: Headers };

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fn = (async (input: URL | RequestInfo, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), headers: new Headers(init?.headers) });
    const next = responses.shift();
    if (!next) throw new Error("za dużo wywołań");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fn, calls };
}

function client(responses: (Response | Error)[], extra: Partial<Parameters<typeof createTessieClient>[0]> = {}) {
  const fetch = fakeFetch(responses);
  const sleeps: number[] = [];
  const c = createTessieClient({
    baseUrl: "https://api.tessie.example/",
    token: TOKEN,
    fetch: fetch.fn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 0,
    ...extra,
  });
  return { c, calls: fetch.calls, sleeps };
}

const ok = (body: unknown) => Response.json(body);
const status = (code: number, headers: Record<string, string> = {}) => new Response("szczegóły błędu", { status: code, headers });

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(TessieError);
    expect(String((error as Error).message)).not.toContain(TOKEN);
    return (error as TessieError).code;
  }
  throw new Error("oczekiwano błędu");
}

describe("zapytania", () => {
  it("przejazdy: distance_format=km, from/to w sekundach Unix, token w nagłówku, nie w adresie", async () => {
    const { c, calls } = client([ok({ results: [{ id: 1 }] })]);
    expect(await c.drives(VIN, FROM, TO)).toEqual([{ id: 1 }]);
    const [call] = calls;
    expect(call!.url.origin + call!.url.pathname).toBe(`https://api.tessie.example/${VIN}/drives`);
    expect(call!.url.searchParams.get("distance_format")).toBe("km");
    expect(call!.url.searchParams.get("from")).toBe(String(FROM.getTime() / 1000));
    expect(call!.url.searchParams.get("to")).toBe(String(TO.getTime() / 1000));
    expect(call!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(call!.url.toString()).not.toContain(TOKEN);
  });

  it("ładowania: distance_format=km", async () => {
    const { c, calls } = client([ok({ results: [] })]);
    await c.charges(VIN, FROM, TO);
    expect(calls[0]!.url.pathname).toBe(`/${VIN}/charges`);
    expect(calls[0]!.url.searchParams.get("distance_format")).toBe("km");
  });

  it("stan: walidacja i obcięcie pól spoza allowlisty", async () => {
    const { c } = client([ok({ vehicle_state: { odometer: 8151.2, timestamp: 1_765_000_000_000 }, drive_state: { shift_state: "P", latitude: 50.1 } })]);
    expect(await c.state(VIN)).toEqual({ vehicle_state: { odometer: 8151.2, timestamp: 1_765_000_000_000 }, drive_state: { shift_state: "P" } });
  });

  it("zły VIN: bez zapytania", async () => {
    const { c, calls } = client([]);
    expect(await codeOf(c.state("../../admin"))).toBe("not_found");
    expect(calls).toHaveLength(0);
  });

  it("odpowiedź bez results albo bez JSON: invalid_response", async () => {
    expect(await codeOf(client([ok({ data: [] })]).c.drives(VIN, FROM, TO))).toBe("invalid_response");
    expect(await codeOf(client([new Response("<html>", { status: 200 })]).c.drives(VIN, FROM, TO))).toBe("invalid_response");
  });
});

describe("ponawianie", () => {
  it("429 z Retry-After: czeka tyle, ile każe serwer, i ponawia", async () => {
    const { c, calls, sleeps } = client([status(429, { "Retry-After": "3" }), ok({ results: [] })]);
    expect(await c.drives(VIN, FROM, TO)).toEqual([]);
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([3000]);
  });

  it("429 bez Retry-After: odstęp wykładniczy", async () => {
    const { c, sleeps } = client([status(429), status(429), status(429), ok({ results: [] })]);
    await c.drives(VIN, FROM, TO);
    expect(sleeps).toEqual([1000, 2000, 4000]);
  });

  it("429 po wszystkich próbach: rate_limited", async () => {
    const { c, calls } = client([status(429), status(429), status(429), status(429)]);
    expect(await codeOf(c.drives(VIN, FROM, TO))).toBe("rate_limited");
    expect(calls).toHaveLength(4);
  });

  it("Retry-After dłuższy niż limit czekania: od razu rate_limited", async () => {
    const { c, calls, sleeps } = client([status(429, { "Retry-After": "3600" })]);
    expect(await codeOf(c.drives(VIN, FROM, TO))).toBe("rate_limited");
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("503 i błąd sieci: ponawia", async () => {
    const { c, calls } = client([status(503), new TypeError("fetch failed"), ok({ results: [] })]);
    expect(await c.charges(VIN, FROM, TO)).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it("przekroczony czas po wszystkich próbach: timeout", async () => {
    const timeout = () => Object.assign(new Error("timeout"), { name: "TimeoutError" });
    const { c } = client([timeout(), timeout()], { maxAttempts: 2 });
    expect(await codeOf(c.state(VIN))).toBe("timeout");
  });

  it("401, 403, 404, 400: bez ponawiania", async () => {
    for (const [code, expected] of [[401, "unauthorized"], [403, "unauthorized"], [404, "not_found"], [400, "http_error"]] as const) {
      const { c, calls } = client([status(code)]);
      expect(await codeOf(c.state(VIN))).toBe(expected);
      expect(calls).toHaveLength(1);
    }
  });
});

describe("parseRetryAfter", () => {
  it("sekundy, data HTTP, brak", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    expect(parseRetryAfter("5", now)).toBe(5000);
    expect(parseRetryAfter("Tue, 01 Dec 2026 10:00:07 GMT", now)).toBe(7000);
    expect(parseRetryAfter("Tue, 01 Dec 2026 09:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(parseRetryAfter("wkrótce", now)).toBeNull();
  });
});

describe("budżet czasu synchronizacji (przegląd F7, M1)", () => {
  it("nie zaczyna ponowienia, które skończyłoby się po terminie: od razu błąd", async () => {
    let now = 0;
    const { c, calls, sleeps } = client([status(503), status(503), ok({ results: [] })], {
      clock: () => now,
      deadline: 5_000,
      timeoutMs: 3_000,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    // 1. próba w t=0; ponowienie po 1 s zaczęłoby się w t=1 s i mogło trwać do t=4 s (mieści się);
    // drugie ponowienie po 2 s (t=3 s) mogłoby trwać do 6 s > 5 s, więc go nie ma.
    expect(await codeOf(c.drives(VIN, FROM, TO))).toBe("server_error");
    expect(calls).toHaveLength(2);
  });

  it("termin już minął: bez zapytania, timeout", async () => {
    const { c, calls } = client([ok({ results: [] })], { clock: () => 10_000, deadline: 5_000 });
    expect(await codeOf(c.state(VIN))).toBe("timeout");
    expect(calls).toHaveLength(0);
  });
});

describe("rozmiar odpowiedzi (przegląd F7, L3)", () => {
  it("odpowiedź ponad limit: invalid_response bez parsowania", async () => {
    const big = new Response("x".repeat(2_000), { status: 200, headers: { "content-length": "2000" } });
    expect(await codeOf(client([big], { maxBytes: 1_000 }).c.drives(VIN, FROM, TO))).toBe("invalid_response");
    const noLength = new Response(JSON.stringify({ results: ["y".repeat(2_000)] }), { status: 200 });
    expect(await codeOf(client([noLength], { maxBytes: 1_000 }).c.drives(VIN, FROM, TO))).toBe("invalid_response");
  });
});
