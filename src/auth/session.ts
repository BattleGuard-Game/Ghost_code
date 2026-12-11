// Session management (AGENTS.md §5)
// - 160-bit random token; only its SHA-256 hash is stored in D1
// - Cookie: HttpOnly; Secure; SameSite=Lax
// - Sliding expiry with an absolute maximum
// - Rotate on login; revoke by deleting the row; support "log out all devices"
import {
  SESSION_MAX_AGE_DAYS,
  SESSION_SLIDING_WINDOW_HOURS,
} from '../config.js';
import { emailBlindIndex } from '../security/crypto.js';
import { encryptString } from '../security/encryption.js';
import { buildSessionCookie } from './cookies.js';

export type SessionEnv = {
  DB: D1Database;
  EMAIL_BLIND_INDEX_SECRET?: string;
  ENCRYPTION_KEY?: string;
};

type Context = { env: SessionEnv };

const SESSION_COOKIE_MAX_AGE = SESSION_MAX_AGE_DAYS * 24 * 60 * 60; // absolute max
const SLIDING_WINDOW_MS = SESSION_SLIDING_WINDOW_HOURS * 60 * 60 * 1000;

type UserRow = {
  id: string;
  username: string | null;
  role: string;
};

// Generate a 160-bit random token using Web Crypto
export function generateSessionToken(): string {
  const array = new Uint8Array(20);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Hash session token for storage using SHA-256 (never store the raw token)
export async function hashSessionToken(token: string): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Find a user by the HMAC email blind index
async function findUserByEmail(c: Context, email: string): Promise<UserRow | null> {
  const secret = c.env.EMAIL_BLIND_INDEX_SECRET;
  if (!secret) throw new Error('EMAIL_BLIND_INDEX_SECRET is not configured');
  const emailHash = await emailBlindIndex(secret, email);
  return c.env.DB
    .prepare(`SELECT id, username, role FROM users WHERE email_hash = ? LIMIT 1`)
    .bind(emailHash)
    .first<UserRow | null>();
}

// Create the user record on first successful login.
// Email is stored AES-256-GCM encrypted; the HMAC blind index stays queryable.
async function createUser(c: Context, email: string): Promise<UserRow> {
  const blindIndexSecret = c.env.EMAIL_BLIND_INDEX_SECRET;
  const encryptionKey = c.env.ENCRYPTION_KEY;
  if (!blindIndexSecret) throw new Error('EMAIL_BLIND_INDEX_SECRET is not configured');
  if (!encryptionKey) throw new Error('ENCRYPTION_KEY is not configured');

  const emailHash = await emailBlindIndex(blindIndexSecret, email);
  const encrypted = await encryptString(encryptionKey, email.trim().toLowerCase());

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO users (id, username, username_lower, email_encrypted, email_key_id, email_hash, role)
     VALUES (?, NULL, NULL, ?, ?, ?, 'user')`
  )
    .bind(id, encrypted.ciphertext, encrypted.keyId, emailHash)
    .run();

  return { id, username: null, role: 'user' };
}

// Create a new session for an authenticated email and return the cookie response.
export async function createSession(c: Context, email: string): Promise<Response> {
  const user = (await findUserByEmail(c, email)) ?? (await createUser(c, email));

  const token = generateSessionToken();
  const tokenHash = await hashSessionToken(token);
  const now = Date.now();

  // Sliding expiry (idle window) with an absolute maximum
  const idleExpiresAt = new Date(now + SLIDING_WINDOW_MS).toISOString();
  const absoluteExpiresAt = new Date(now + SESSION_COOKIE_MAX_AGE * 1000).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO sessions (id_hash, user_id, idle_expires_at, absolute_expires_at) VALUES (?, ?, ?, ?)`
  )
    .bind(tokenHash, user.id, idleExpiresAt, absoluteExpiresAt)
    .run();

  const body = JSON.stringify({
    success: true,
    needsUsername: user.username === null,
  });

  const response = new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  response.headers.set('Set-Cookie', buildSessionCookie(token, SESSION_COOKIE_MAX_AGE));
  return response;
}

export type SessionUser = {
  userId: string;
  username: string | null;
  role: string;
};

// Resolve a session token to its user, applying sliding expiry.
// Returns null for missing, idle-expired or absolute-expired sessions.
export async function verifySession(c: Context, token: string): Promise<SessionUser | null> {
  if (!token) return null;

  const tokenHash = await hashSessionToken(token);
  const row = await c.env.DB.prepare(
    `SELECT s.user_id, s.idle_expires_at, s.absolute_expires_at, u.username, u.role
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = ?`
  )
    .bind(tokenHash)
    .first<{
      user_id: string;
      idle_expires_at: string;
      absolute_expires_at: string;
      username: string | null;
      role: string;
    }>();

  if (!row) return null;

  const now = Date.now();
  if (new Date(row.absolute_expires_at).getTime() < now) return null;
  if (new Date(row.idle_expires_at).getTime() < now) {
    // Idle-expired: revoke the row
    await c.env.DB.prepare(`DELETE FROM sessions WHERE id_hash = ?`).bind(tokenHash).run();
    return null;
  }

  // Sliding window: extend the idle expiry (never beyond the absolute maximum)
  const newIdle = now + SLIDING_WINDOW_MS;
  if (newIdle > new Date(row.idle_expires_at).getTime()) {
    await c.env.DB.prepare(`UPDATE sessions SET idle_expires_at = ? WHERE id_hash = ?`)
      .bind(new Date(Math.min(newIdle, new Date(row.absolute_expires_at).getTime())).toISOString(), tokenHash)
      .run();
  }

  return { userId: row.user_id, username: row.username, role: row.role };
}

// Convenience: resolve a token to just the user id (null if invalid)
export async function verifySessionToken(c: Context, token: string): Promise<string | null> {
  const user = await verifySession(c, token);
  return user?.userId ?? null;
}

// Revoke a single session (logout)
export async function deleteSession(c: Context, token: string): Promise<void> {
  if (!token) return;
  const tokenHash = await hashSessionToken(token);
  await c.env.DB.prepare(`DELETE FROM sessions WHERE id_hash = ?`).bind(tokenHash).run();
}

// Revoke every session for a user ("log out all devices")
export async function deleteAllSessionsForUser(c: Context, userId: string): Promise<void> {
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId).run();
}
