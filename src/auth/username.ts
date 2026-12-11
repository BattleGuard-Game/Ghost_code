// Username validation and availability
import {
  USERNAME_MIN_LEN,
  USERNAME_MAX_LEN,
  RESERVED_USERNAMES,
  USERNAME_REGEX,
} from '../config.js';

// Minimal context: only the D1 binding is needed here.
export type UsernameContext = { env: { DB: D1Database } };

export type AvailabilityResult = {
  available: boolean;
  reason?: string;
};

// Pure validation: format + reserved names. No I/O.
export function validateUsernameFormat(username: string): AvailabilityResult {
  if (!USERNAME_REGEX.test(username)) {
    return {
      available: false,
      reason: `Username must be ${USERNAME_MIN_LEN}-${USERNAME_MAX_LEN} characters, ASCII letters, numbers, and underscores only`,
    };
  }

  const lowerUsername = username.toLowerCase();
  if (RESERVED_USERNAMES.has(lowerUsername)) {
    return {
      available: false,
      reason: 'This username is reserved',
    };
  }

  return { available: true };
}

// Full availability check: validation + D1 lookup on username_lower.
export async function checkUsernameAvailability(
  c: UsernameContext,
  username: string
): Promise<AvailabilityResult> {
  const formatResult = validateUsernameFormat(username);
  if (!formatResult.available) {
    return formatResult;
  }

  const db = c.env.DB;
  const result = await db
    .prepare(`SELECT id FROM users WHERE username_lower = ? LIMIT 1`)
    .bind(username.toLowerCase())
    .all<{ id: string }>();

  const taken = (result.results?.length ?? 0) > 0;
  if (taken) {
    return { available: false, reason: 'Username already taken' };
  }

  return { available: true };
}

// Normalize username (lowercase for storage in username_lower)
export function normalizeUsername(username: string): string {
  return username.toLowerCase();
}

// Set username for a user (first-time choice, e.g. after OAuth login)
export async function setUsername(
  c: UsernameContext,
  userId: string,
  username: string
): Promise<boolean> {
  const db = c.env.DB;
  const lowerUsername = normalizeUsername(username);

  // Check user exists and has no username yet
  const existingResult = await db
    .prepare(`SELECT id, username FROM users WHERE id = ?`)
    .bind(userId)
    .first<{ id: string; username: string | null }>();

  if (!existingResult || existingResult.username) {
    return false;
  }

  // Check availability (format, reserved names, uniqueness)
  const availability = await checkUsernameAvailability(c, username);
  if (!availability.available) {
    return false;
  }

  // Set username and record history in one transaction
  await db.batch([
    db
      .prepare(`UPDATE users SET username = ?, username_lower = ? WHERE id = ?`)
      .bind(username, lowerUsername, userId),
    db
      .prepare(
        `INSERT INTO username_history (id, user_id, username, changed_at) VALUES (?, ?, ?, ?)`
      )
      .bind(crypto.randomUUID(), userId, lowerUsername, new Date().toISOString()),
  ]);

  return true;
}
