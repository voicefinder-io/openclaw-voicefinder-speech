import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The OpenClaw host provides `openclaw/plugin-sdk/*` at runtime. Tests run against small local
// stand-ins so they need neither a Gateway nor network access (the live check uses real fetch).
const stub = (name: string) => fileURLToPath(new URL(`./test/stubs/${name}.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "openclaw/plugin-sdk/plugin-entry": stub("plugin-entry"),
      "openclaw/plugin-sdk/secret-input": stub("secret-input"),
      "openclaw/plugin-sdk/ssrf-runtime": stub("ssrf-runtime"),
      "openclaw/plugin-sdk/provider-binary-stream": stub("provider-binary-stream"),
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
