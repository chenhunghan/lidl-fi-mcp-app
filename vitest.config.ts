import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: "test/support/build.ts",
    setupFiles: "test/support/offline.mjs",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Most of the time is spent waiting, and other programs need this computer too
    maxWorkers: 3,
  },
});
