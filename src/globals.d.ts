// Global declarations for values injected at runtime.
//
// - ADMIN_PATH / OTP_SECRET / EMAIL_BLIND_INDEX_SECRET are Wrangler secrets.
//   In the Workers runtime they appear on `env` (Hono context bindings), and in
//   Node/vitest they appear on `process.env`. Declaring them on globalThis lets
//   config.ts read them in either runtime without `any` casts.

declare global {
  var ADMIN_PATH: string | undefined;
  var OTP_SECRET: string | undefined;
  var EMAIL_BLIND_INDEX_SECRET: string | undefined;

  // Minimal Node fallback so config.ts can read env vars under vitest/Node.
  // The Workers runtime reads these from bindings (Hono c.env) instead.
  var process: { env: Record<string, string | undefined> };
}

export {};
