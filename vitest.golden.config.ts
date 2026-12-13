import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Test golden (D-008): dane z treści zadania → dokładnie oczekiwane alerty. Osobna komenda (`pnpm test:golden`),
// żeby wynik był widoczny w CI i w README jako dowód zgodności z analizą §4.
process.env.TZ = "UTC";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: {
    include: ["tests/golden/**/*.test.ts"],
    env: { TZ: "UTC" },
  },
});
