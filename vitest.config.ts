import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Tests that touch the database share one test database, so run files one at a time.
    fileParallelism: false,
  },
});
