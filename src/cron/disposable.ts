// Cron handlers for scheduled cleanup tasks
// Used by wrangler.toml crons triggers
// See AGENTS.md §4: Cron purges expired OTPs, tokens, sessions
import { refreshDisposableList, fetchDisposableList } from '../security/disposable.js';

export type CronEnv = {
  DISPOSABLE?: KVNamespace; // Optional binding
};

// Cloudflare Workers cron handler: receives ScheduledEvent and env
type ScheduledHandler = (event: { scheduledTime: number; lastRunDuration?: number; caseSensitive: boolean }, env: CronEnv, ctx: { waitUntil: (promise: Promise<unknown>) => void }) => Promise<Response>;

/**
 * Update the disposable email blocklist from the public source.
 * Runs hourly via cron; updates KV store atomically.
 */
export const updateDisposableList: ScheduledHandler = async (_event, env, _ctx): Promise<Response> => {
  const kv = env.DISPOSABLE;
  if (!kv) {
    return new Response('KV not configured', { status: 503 });
  }

  const domains = await fetchDisposableList();
  const result = await refreshDisposableList(kv, domains);

  console.log(
    JSON.stringify({
      event: 'disposable_refresh',
      domains_count: domains.length,
      updated: result.updated,
      errors: result.errors,
    })
  );

  return new Response(`Updated ${result.updated} domains, ${result.errors} errors`, { status: 200 });
};

/**
 * Cleanup expired records from D1
 * - OTP attempts
 * - Recovery tokens
 * - Sessions (idle + absolute expiry)
 */
export const cleanupExpired: ScheduledHandler = async (_event, env, _ctx): Promise<Response> => {
  const db = (env as CronEnv & { DB: D1Database }).DB;
  const now = Date.now();

  if (!db) {
    return new Response('DB not configured', { status: 503 });
  }

  // Delete expired OTP attempts (TTL = 1 hour from created_at or expires_at)
  const otpDeleted = await db
    .prepare(`DELETE FROM otp_attempts WHERE expires_at < ?`)
    .bind(new Date(now - 10 * 60 * 1000).toISOString())
    .run();

  // Delete expired recovery tokens
  const recoveryDeleted = await db
    .prepare(`DELETE FROM recovery_tokens WHERE expires_at < ?`)
    .bind(new Date(now - 15 * 60 * 1000).toISOString())
    .run();

  // Delete expired sessions (idle and absolute expiry)
  const idleExpired = await db
    .prepare(`DELETE FROM sessions WHERE idle_expires_at < ?`)
    .bind(new Date(now - 2 * 60 * 60 * 1000).toISOString())
    .run();

  const absoluteExpired = await db
    .prepare(`DELETE FROM sessions WHERE absolute_expires_at < ?`)
    .bind(new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString())
    .run();

  console.log(
    JSON.stringify({
      event: 'cleanup_completed',
      otp_attempts_deleted: otpDeleted.meta?.changes ?? 0,
      recovery_tokens_deleted: recoveryDeleted.meta?.changes ?? 0,
      sessions_idle_expired: idleExpired.meta?.changes ?? 0,
      sessions_absolute_expired: absoluteExpired.meta?.changes ?? 0,
    })
  );

  return new Response(JSON.stringify({
    status: 'cleanup completed',
    otp_attempts_deleted: otpDeleted.meta?.changes ?? 0,
    recovery_tokens_deleted: recoveryDeleted.meta?.changes ?? 0,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

/**
 * Combined scheduled handler that runs both tasks.
 * Cloudflare Workers cron triggers can only call a single exported function.
 * We export this as the primary handler and call the sub-handlers.
 */
export const onScheduled: ScheduledHandler = async (event, env, ctx): Promise<Response> => {
  const results = await Promise.allSettled([
    updateDisposableList(event, env, ctx),
    cleanupExpired(event, env, ctx),
  ]);

  return new Response(JSON.stringify({
    status: 'scheduled tasks completed',
    disposable_refresh: results[0].status === 'fulfilled' ? 'ok' : 'failed',
    cleanup: results[1].status === 'fulfilled' ? 'ok' : 'failed',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};