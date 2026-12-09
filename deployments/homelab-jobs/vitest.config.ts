import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          GATEWAY_TOKEN: "gw",
          APP_TOKENS: '{"unreel":"app"}',
          STACK_TOKENS: '{"unreel":"stk"}',
        },
      },
    }),
  ],
});
