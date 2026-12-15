import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Same "@/..." shortcut as the screens use (tsconfig paths), for tests of screen helpers.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Tests that touch the database share one test database, so run files one at a time.
    fileParallelism: false,
  },
});
