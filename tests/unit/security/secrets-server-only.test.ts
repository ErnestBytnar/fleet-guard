import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Z-10: sekrety czytane z process.env wyłącznie w modułach serwera (`import "server-only"` albo route handler
// w app/api), nigdy w komponencie klienta i nigdy pod nazwą z prefiksem NEXT_PUBLIC_ (Next wkleja takie wartości
// do kodu przeglądarki przy budowaniu). Reguła z .claude/rules/app.md, tu sprawdzana na kodzie źródłowym.

const ROOT = join(import.meta.dirname, "..", "..", "..");
const SECRETS = ["SUPABASE_SECRET_KEY", "TESSIE_API_TOKEN", "CRON_SECRET"];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : [];
  });
}

const files = ["app", "lib", "components"].flatMap((d) => sources(join(ROOT, d))).concat(join(ROOT, "proxy.ts"));
const rel = (p: string) => relative(ROOT, p).split(sep).join("/");

describe("sekrety tylko po stronie serwera (Z-10)", () => {
  it("skanuje kod aplikacji", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("process.env.<sekret> tylko w module server-only albo w route handlerze app/api", () => {
    const offenders = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      const reads = SECRETS.some(
        (s) =>
          new RegExp(`process\\.env(\\.${s}\\b|\\[["']${s}["']\\])`).test(src) ||
          new RegExp(`\\{[^}]*\\b${s}\\b[^}]*\\}\\s*=\\s*process\\.env`).test(src),
      );
      if (!reads) return false;
      const serverOnly = /^import ["']server-only["'];?$/m.test(src);
      const apiRoute = /^app\/api\/.*\/route\.ts$/.test(rel(f));
      return !(serverOnly || apiRoute);
    });
    expect(offenders.map(rel)).toEqual([]);
  });

  it("komponenty klienta nie czytają process.env poza NEXT_PUBLIC_", () => {
    const offenders = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      if (!/^["']use client["'];?$/m.test(src)) return false;
      return /process\.env\.(?!NEXT_PUBLIC_)\w+/.test(src) || /process\.env\[/.test(src) || /\}\s*=\s*process\.env\b/.test(src);
    });
    expect(offenders.map(rel)).toEqual([]);
  });

  it("żaden sekret nie ma nazwy z prefiksem NEXT_PUBLIC_ (kod, .env.example)", () => {
    const all = [...files, join(ROOT, ".env.example")].filter((f) =>
      SECRETS.some((s) => readFileSync(f, "utf8").includes(`NEXT_PUBLIC_${s}`)),
    );
    expect(all.map(rel)).toEqual([]);
  });
});
