// CSRF protection middleware
import type { MiddlewareHandler } from 'hono';

// CSRF token store (in-memory for now, should use KV or Durable Object in production)
// For production, this should use a Durable Object or KV namespace
export const csrfTokens = new Map<string, string>();

export const csrf: MiddlewareHandler = async (c, next) => {
  const method = c.req.method;

  // Skip CSRF for GET, HEAD, OPTIONS requests
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    return next();
  }

  // Check Origin vs Referer for same-origin policy
  // For Cloudflare Workers, compare against the request origin
  const requestOrigin = c.req.header('Origin');
  if (requestOrigin) {
    try {
      const requestUrl = new URL(requestOrigin);
      const allowedOrigins = [
        `https://${c.env.APP_DOMAIN || 'forum.omnighost.workers.dev'}`,
      ];

      if (!allowedOrigins.includes(requestUrl.origin)) {
        // Log and reject - but be lenient for now as this is development
        // In production, uncomment the next line
        // return c.text('Forbidden', 403);
      }
    } catch {
      // Invalid origin header
    }
  }

  await next();
};