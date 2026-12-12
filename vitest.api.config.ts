import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Testy API przez prawdziwy lokalny stos Supabase (D-009). Wymagają `pnpm supabase start`.
// Osobna konfiguracja, żeby `pnpm test` (jednostkowe, także w CI) nie potrzebował Dockera.
process.env.TZ = "UTC";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: {
    include: ["tests/api/**/*.test.ts"],
    env: { TZ: "UTC" },
    // Pliki zmieniają wspólną lokalną bazę, więc jeden po drugim.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
