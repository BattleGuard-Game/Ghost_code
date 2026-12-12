// OmniGhost Forum — Configuration (single source of truth)

export const APP_NAME = "OmniGhost Forum";
export const APP_DOMAIN = "forum.omnighost.workers.dev";
export const SENDER_EMAIL = "no-reply@forum.omnighost.workers.dev";

// --- Environment ---
// ADMIN_PATH is loaded from wrangler secrets (random 128-bit value).
// For local testing or dev, use process.env.ADMIN_PATH.
let _adminPath = '';
try {
  // In Workers runtime, ADMIN_PATH is a global injected by Wrangler
  if (globalThis.ADMIN_PATH !== undefined) {
    _adminPath = globalThis.ADMIN_PATH;
  }
} catch {
  // In Node/vitest, globalThis.ADMIN_PATH won't exist
}
if (!_adminPath && process.env.ADMIN_PATH) {
  _adminPath = process.env.ADMIN_PATH;
}
export const ADMIN_PATH = _adminPath;

// --- Limits ---
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const SESSION_MAX_AGE_DAYS = 30;
export const SESSION_SLIDING_WINDOW_HOURS = 24;
export const MAGIC_LINK_TTL_MINUTES = 15;
export const USERNAME_MIN_LEN = 3;
export const USERNAME_MAX_LEN = 20;
export const USERNAME_CHANGE_COOLDOWN_DAYS = 30;
export const USERNAME_HISTORY_RETENTION_DAYS = 90;
export const ADMIN_SESSION_IDLE_TIMEOUT_MINUTES = 15;
export const ADMIN_SESSION_MAX_AGE_HOURS = 1;

// --- Reserved usernames ---
export const RESERVED_USERNAMES = new Set([
  "admin", "mod", "support", "root", "api", "system",
  "omnighost", "omni", "ghost", "official", "staff"
]);

// --- Validation regex (case-insensitive for display) ---
export const USERNAME_REGEX = /^[a-z0-9_]{3,20}$/i;

// --- Rate limit defaults ---
export const RATE_LIMIT_DEFAULTS = {
  otpRequest: { limit: 3, windowSec: 3600 },
  otpVerify: { limit: 5, windowSec: 600 },
  usernameCheck: { limit: 30, windowSec: 60 },
  dmSend: { limit: 10, windowSec: 60 },
  recoveryRequest: { limit: 2, windowSec: 3600 },
  recoveryConfirm: { limit: 10, windowSec: 3600 },
  oauthStart: { limit: 10, windowSec: 600 },
  oauthCallback: { limit: 10, windowSec: 600 },
} as const;

// --- Upload ---
export const MAX_UPLOAD_SIZE = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_MIME_TYPES = [
  "image/png", "image/jpeg", "image/gif", "image/webp",
  "text/plain", "application/pdf",
] as const;

// --- Disposable email ---
export const DISPOSABLE_LIST_REFRESH_CRON = "0 3 * * *";

// --- Secret keys (loaded from env at runtime) ---
// These are expected to be provided via wrangler secrets.
// In tests, fall back to a test-specific value.
export const getOTPSecret = (): string | undefined => {
  return globalThis.OTP_SECRET ?? process.env.OTP_SECRET;
};
export const getEmailBlindIndexSecret = (): string | undefined => {
  return globalThis.EMAIL_BLIND_INDEX_SECRET ?? process.env.EMAIL_BLIND_INDEX_SECRET;
};