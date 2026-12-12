// Magic-link account recovery (AGENTS.md §5)
//
// - Recovery links are for ACCOUNT RECOVERY ONLY, never normal login.
// - Single-use: the token row is deleted on successful consumption.
// - 15-minute TTL.
// - Only the SHA-256 hash of the token is stored in D1 (never the raw token).
// - No account enumeration: request responses are identical whether or not
//   the email exists (enforced in the route; email send failures are silent).
import { MAGIC_LINK_TTL_MINUTES, APP_NAME, APP_DOMAIN } from '../config.js';
import { sendEmail } from '../email/send.js';
import { sha256Hex, normalizeEmail, emailBlindIndex } from '../security/crypto.js';
import { decryptFromStorage } from '../security/encryption.js';

export type RecoveryEnv = {
  DB: D1Database;
  EMAIL_BLIND_INDEX_SECRET?: string;
  ENCRYPTION_KEY?: string;
  RESEND_API_KEY?: string;
  POSTMARK_API_KEY?: string;
};

type Context = { env: RecoveryEnv };

// Generate a 256-bit single-use recovery token (64 hex chars).
export function generateRecoveryToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Tokens are hashed with plain SHA-256 per AGENTS.md §5 (magic links).
export async function hashRecoveryToken(token: string): Promise<string> {
  return sha256Hex(token);
}

export function recoveryExpiryIso(nowMs: number = Date.now()): string {
  return new Date(nowMs + MAGIC_LINK_TTL_MINUTES * 60 * 1000).toISOString();
}

export function isRecoveryTokenExpired(expiresAtIso: string, nowMs: number = Date.now()): boolean {
  return new Date(expiresAtIso).getTime() < nowMs;
}

export function buildRecoveryLink(token: string): string {
  return `https://${APP_DOMAIN}/auth/recovery/verify?token=${token}`;
}

// Look up a user id by email through the HMAC blind index (never the ciphertext).
async function lookupUserIdByEmail(c: Context, email: string): Promise<string | null> {
  const secret = c.env.EMAIL_BLIND_INDEX_SECRET;
  if (!secret) throw new Error('EMAIL_BLIND_INDEX_SECRET is not configured');
  const emailHash = await emailBlindIndex(secret, normalizeEmail(email));
  const row = await c.env.DB
    .prepare(`SELECT id FROM users WHERE email_hash = ? LIMIT 1`)
    .bind(emailHash)
    .first<{ id: string } | null>();
  return row?.id ?? null;
}

// Create a recovery token for the account behind this email and email the
// magic link. Returns { delivered } so the route can log internally while
// answering the client with an identical response either way.
// Unknown emails resolve to { delivered: false } with no error — no enumeration.
export async function requestRecoveryLink(
  c: Context,
  email: string
): Promise<{ delivered: boolean }> {
  const userId = await lookupUserIdByEmail(c, email);
  if (!userId) return { delivered: false };

  const token = generateRecoveryToken();
  const tokenHash = await hashRecoveryToken(token);
  const expiresAt = recoveryExpiryIso();

  // A new recovery request invalidates any previous outstanding token:
  // only one live token per user.
  await c.env.DB.prepare(`DELETE FROM recovery_tokens WHERE user_id = ?`).bind(userId).run();
  await c.env.DB.prepare(
    `INSERT INTO recovery_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)`
  )
    .bind(tokenHash, userId, expiresAt)
    .run();

  const link = buildRecoveryLink(token);
  const result = await sendEmail(c.env, {
    to: email,
    subject: `${APP_NAME} account recovery`,
    text: [
      `Use this link to recover your ${APP_NAME} account:`,
      link,
      ``,
      `The link works once and expires in ${MAGIC_LINK_TTL_MINUTES} minutes.`,
      `If you did not request recovery, ignore this email — your account is unchanged.`,
    ].join('\n'),
    template: 'recovery',
  });

  return { delivered: result.sent };
}

export type ConsumedRecovery = {
  userId: string;
  email: string;
};

// Consume a recovery token: TTL check, single use. Tokens are compared by
// hash lookup (the raw token never enters a query as a comparable value).
// Returns the user id and their decrypted email (needed to issue a session),
// or null when the token is unknown, expired or already used.
export async function consumeRecoveryToken(
  c: Context,
  token: string
): Promise<ConsumedRecovery | null> {
  const encryptionKey = c.env.ENCRYPTION_KEY;
  if (!encryptionKey) throw new Error('ENCRYPTION_KEY is not configured');

  if (!token || token.length !== 64) return null;
  const tokenHash = await hashRecoveryToken(token);

  const row = await c.env.DB.prepare(
    `SELECT rt.user_id, rt.expires_at, u.email_encrypted
     FROM recovery_tokens rt JOIN users u ON u.id = rt.user_id
     WHERE rt.token_hash = ? LIMIT 1`
  )
    .bind(tokenHash)
    .first<{
      user_id: string;
      expires_at: string;
      email_encrypted: string;
    }>();

  if (!row) return null;

  if (isRecoveryTokenExpired(row.expires_at)) {
    // Expired: remove the row so it can never be replayed later.
    await c.env.DB.prepare(`DELETE FROM recovery_tokens WHERE token_hash = ?`)
      .bind(tokenHash)
      .run();
    return null;
  }

  // Single use: delete before doing anything else (delete-first consumption).
  await c.env.DB.prepare(`DELETE FROM recovery_tokens WHERE token_hash = ?`)
    .bind(tokenHash)
    .run();

  const email = await decryptFromStorage(encryptionKey, row.email_encrypted);
  if (!email) return null;

  return { userId: row.user_id, email: normalizeEmail(email) };
}
