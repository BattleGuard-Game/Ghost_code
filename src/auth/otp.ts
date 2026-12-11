// OTP generation and verification
// OTPs are stored as HMAC-SHA256 keyed with a server secret (never plain text,
// never plain SHA-256). The email blind index is HMAC-SHA256 with a second
// secret so encrypted emails remain lookup-able (AGENTS.md §5, §9).
import { APP_NAME, OTP_TTL_MINUTES, OTP_MAX_ATTEMPTS } from '../config.js';
import { sendEmail } from '../email/send.js';
import { hmacHex, constantTimeEqual, emailBlindIndex } from '../security/crypto.js';

export type OtpEnv = {
  DB: D1Database;
  OTP_SECRET?: string;
  EMAIL_BLIND_INDEX_SECRET?: string;
};

// Generate a 6-digit OTP using a cryptographically secure RNG
export function generateOtpCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  // 100000..999999 via rejection-free modulo of a large range (bias negligible for 6 digits)
  return String(100000 + (buf[0] % 900000));
}

// HMAC blind index for email lookups (encrypted emails cannot be queried directly)
export async function hashEmailForLookup(
  blindIndexSecret: string,
  email: string
): Promise<string> {
  return emailBlindIndex(blindIndexSecret, email);
}

// Hash OTP: HMAC-SHA256 keyed with the server secret, over email + code
async function hashOtp(secret: string, otp: string, email: string): Promise<string> {
  return hmacHex(secret, `${email.toLowerCase()}:${otp}`);
}

function requireSecret(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

// Generate and store an OTP for an email, then send it.
// A new OTP invalidates the old one (single row per email, upsert).
export async function generateOTP(c: { env: OtpEnv }, email: string): Promise<void> {
  const otpSecret = requireSecret(c.env.OTP_SECRET, 'OTP_SECRET');
  const blindIndexSecret = requireSecret(c.env.EMAIL_BLIND_INDEX_SECRET, 'EMAIL_BLIND_INDEX_SECRET');

  const emailHash = await hashEmailForLookup(blindIndexSecret, email);
  const otp = generateOtpCode();
  const otpHash = await hashOtp(otpSecret, otp, email);
  const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO otp_attempts (email_hash, otp_hash, attempts, expires_at)
     VALUES (?, ?, 0, ?)
     ON CONFLICT(email_hash) DO UPDATE SET otp_hash = excluded.otp_hash, attempts = 0, expires_at = excluded.expires_at`
  )
    .bind(emailHash, otpHash, expiresAt)
    .run();

  // Send the email (failover handled by sendEmail wrapper)
  await sendEmail(c.env as unknown as Record<string, unknown>, {
    to: email,
    subject: `Your ${APP_NAME} login code`,
    text: `Your login code is: ${otp}\n\nIt expires in ${OTP_TTL_MINUTES} minutes.\nIf you did not request this, ignore this email.`,
    template: 'otp',
  });
}

// Verify an OTP. Returns true if valid; enforces max attempts and TTL.
export async function verifyOTP(c: { env: OtpEnv }, email: string, otp: string): Promise<boolean> {
  const otpSecret = c.env.OTP_SECRET;
  const blindIndexSecret = c.env.EMAIL_BLIND_INDEX_SECRET;
  if (!otpSecret || !blindIndexSecret) return false;

  const emailHash = await hashEmailForLookup(blindIndexSecret, email);

  const record = await c.env.DB.prepare(
    `SELECT otp_hash, attempts, expires_at FROM otp_attempts WHERE email_hash = ?`
  )
    .bind(emailHash)
    .first<{ otp_hash: string; attempts: number; expires_at: string }>();

  if (!record) return false;

  // TTL check
  if (new Date(record.expires_at).getTime() < Date.now()) {
    await c.env.DB.prepare(`DELETE FROM otp_attempts WHERE email_hash = ?`).bind(emailHash).run();
    return false;
  }

  // Max attempts check
  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    return false;
  }

  const expected = await hashOtp(otpSecret, otp, email);

  if (!constantTimeEqual(expected, record.otp_hash)) {
    await c.env.DB.prepare(`UPDATE otp_attempts SET attempts = attempts + 1 WHERE email_hash = ?`)
      .bind(emailHash)
      .run();
    return false;
  }

  // Single use: delete on success
  await c.env.DB.prepare(`DELETE FROM otp_attempts WHERE email_hash = ?`).bind(emailHash).run();
  return true;
}
