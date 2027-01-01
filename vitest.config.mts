import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["backend/tests/**/*.test.ts", "clients/**/*.test.js"],
    exclude: ["dist/**", "node_modules/**"]
  }
});
