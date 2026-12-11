// Rate limiting middleware
//
// NOTE: this in-memory limiter works per isolate and is fine for local dev.
// Production must use a Durable Object or the Cloudflare Rate Limiting binding
// (AGENTS.md §9) — KV is never acceptable for counters.
import type { MiddlewareHandler } from 'hono';
import { RATE_LIMIT_DEFAULTS } from '../config.js';

type Endpoint = keyof typeof RATE_LIMIT_DEFAULTS;

const rateLimits = new Map<string, { count: number; resetTime: number }>();

// Defaults for the global limiter
const GLOBAL_LIMIT = 100;
const GLOBAL_WINDOW_SEC = 60;

type RequestLike = { req: { header: (name: string) => string | undefined } };

function getRateLimitKey(c: RequestLike, endpoint: string): string {
  const ip =
    c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'unknown';
  return `${ip}:${endpoint}`;
}

function enforceLimit(
  c: RequestLike & {
    header: (name: string, value: string) => void;
    json: (data: unknown, status: number) => Response;
  },
  endpoint: string,
  limit: number,
  windowSec: number
): Response | null {
  const key = getRateLimitKey(c, endpoint);
  const now = Date.now();
  const windowMs = windowSec * 1000;

  const record = rateLimits.get(key);
  const timeUntilReset = record ? Math.max(0, record.resetTime - now) : windowMs;

  if (record && record.count >= limit && now < record.resetTime) {
    c.header('Retry-After', String(Math.ceil(timeUntilReset / 1000)));
    return c.json({ error: 'Rate limit exceeded' }, 429);
  }

  const newCount = record && now < record.resetTime ? record.count + 1 : 1;
  const newResetTime = record && now < record.resetTime ? record.resetTime : now + windowMs;

  rateLimits.set(key, { count: newCount, resetTime: newResetTime });

  c.header('X-RateLimit-Limit', String(limit));
  c.header('X-RateLimit-Remaining', String(Math.max(0, limit - newCount)));
  c.header('X-RateLimit-Reset', String(Math.ceil(newResetTime / 1000)));

  return null;
}

// Global limiter applied to every request
export const rateLimiter: MiddlewareHandler = async (c, next) => {
  const limited = enforceLimit(c, 'global', GLOBAL_LIMIT, GLOBAL_WINDOW_SEC);
  if (limited) return limited;
  await next();
};

// Per-endpoint limiter configured from RATE_LIMIT_DEFAULTS in config.ts.
// Usage: app.post('/auth/otp/request', withRateLimit('otpRequest'), handler)
export function withRateLimit(endpoint: Endpoint): MiddlewareHandler {
  const { limit, windowSec } = RATE_LIMIT_DEFAULTS[endpoint];
  return async (c, next) => {
    const limited = enforceLimit(c, endpoint, limit, windowSec);
    if (limited) return limited;
    await next();
  };
}
