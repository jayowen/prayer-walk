import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/__tests__/**/*.test.ts"],
    // The database tests share one Postgres database.
    fileParallelism: false,
  },
});
