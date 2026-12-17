import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // JSX is compiled by Vite's built-in transform; no React plugin needed for tests.
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: [
      { find: /^@\/i18n\//, replacement: path.resolve(__dirname, "src/i18n") + "/" },
      { find: /^@\//, replacement: path.resolve(__dirname, ".") + "/" },
    ],
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["**/*.test.{ts,tsx}"],
    exclude: ["node_modules/**", ".next/**"],
  },
});
