import { defineConfig } from "vitest/config";

// Force unit tests to stay purely in-memory (no disk writes) unless
// CHOWKSETU_MEMORY_FILE is explicitly set.
process.env.NODE_ENV = "test";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
});
