import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localExec, localSql, localStack, type LocalStack } from "./local-stack";

// W3 (D-026): hook before_user_created widziany z API, tak jak widzi go atakujący z kluczem publishable.
// Rejestracja e-mailem działa tylko lokalnie (flaga allow_email_signup z seeda); w produkcji to samo sprawdza
// `pnpm check:prod-auth` (e-mail wyłączony) i logowanie Google.

const HOOK_MESSAGE = "Brak dostępu do aplikacji. Skontaktuj się z administratorem.";

// Losowe nazwy: test nie zależy od stanu bazy i nie koliduje z poprzednim przebiegiem.
const runId = randomUUID().slice(0, 8);
const allowedDomain = `w3-dozwolona-${runId}.test`;
const foreignDomain = `w3-obca-${runId}.test`;

let stack: LocalStack;
// Ustawiane dopiero po pierwszym zapytaniu z potwierdzonym lokalnym celem; bez tego afterAll niczego nie kasuje.
let verifiedLocal = false;

async function signUp(email: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${stack.apiUrl}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: stack.publishableKey, "content-type": "application/json" },
    body: JSON.stringify({ email, password: `W3-${randomUUID()}` }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function usersWithEmail(email: string): number {
  const [row] = localSql<{ n: number }>(`select count(*)::int as n from auth.users where email = '${email}'`);
  return row?.n ?? -1;
}

beforeAll(() => {
  stack = localStack();
  const [settings] = localSql<{ allow_email_signup: boolean }>(
    "select allow_email_signup from private.auth_settings",
  );
  verifiedLocal = true;
  if (settings?.allow_email_signup !== true) {
    throw new Error("Lokalna flaga allow_email_signup jest wyłączona; uruchom `pnpm supabase db reset` (seed).");
  }
  expect(localExec(`insert into public.allowed_domains (domain) values ('${allowedDomain}')`)).toBe("INSERT 0 1");
});

afterAll(() => {
  if (!verifiedLocal) return;
  localExec(`delete from auth.users where email like '%@w3-%-${runId}.test'`);
  localExec(`delete from public.allowed_domains where domain = '${allowedDomain}'`);
});

describe("rejestracja przez API (hook before_user_created)", () => {
  it("odrzuca adres spoza allowed_domains i bez zaproszenia: 403 z komunikatem hooka, bez konta", async () => {
    const email = `ktos@${foreignDomain}`;

    const { status, body } = await signUp(email);

    expect(status).toBe(403);
    expect(body.msg).toBe(HOOK_MESSAGE);
    expect(usersWithEmail(email)).toBe(0);
  });

  it("przyjmuje adres z domeny z allowed_domains: 200 i konto w auth.users", async () => {
    const email = `pracownik@${allowedDomain}`;

    const { status } = await signUp(email);

    expect(status).toBe(200);
    expect(usersWithEmail(email)).toBe(1);
  });
});
