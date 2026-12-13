import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dbErrorMessage, GENERIC_ERROR } from "@/lib/reservations/errors";

// Każdy kod FGnnn rzucany przez migracje ma komunikat dla użytkownika (nowy kod bez komunikatu = ogólny błąd).
// FG024 (odczyt niezmienny) i FG020 dotyczą ścieżek bez UI pracownika, ale też mają tekst.

const migrationsDir = join(process.cwd(), "supabase", "migrations");
const codes = new Set(
  readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .flatMap((f) => [...readFileSync(join(migrationsDir, f), "utf8").matchAll(/errcode = '(FG\d{3})'/g)].map((m) => m[1]!)),
);

describe("komunikaty błędów bazy", () => {
  it("migracje rzucają kody FG", () => {
    expect(codes.size).toBeGreaterThanOrEqual(20);
  });

  it.each([...codes].sort())("%s ma własny komunikat", (code) => {
    expect(dbErrorMessage(code)).not.toBe(GENERIC_ERROR);
  });

  it("nieznany kod i brak kodu: komunikat ogólny bez szczegółów", () => {
    expect(dbErrorMessage("XX000")).toBe(GENERIC_ERROR);
    expect(dbErrorMessage(undefined)).toBe(GENERIC_ERROR);
  });
});
