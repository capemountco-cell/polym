import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts", "supabase/functions/_shared/*.test.ts"],
    // Tests never reach the network or the user's keys: unset them for every test run.
    env: { POLYMARKET_KEY_ID: "", POLYMARKET_SECRET_KEY: "", POLYMARKET_LIVE_TRADING: "" },
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
