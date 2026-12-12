import { defineConfig } from "vitest/config";

// Testy zawsze w UTC, niezależnie od strefy maszyny (CLAUDE.md, „Czas”).
// Ustawione tutaj, a nie przez `TZ=UTC vitest`, bo ta składnia nie działa na Windowsie.
process.env.TZ = "UTC";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    env: { TZ: "UTC" },
  },
});
