// Security headers middleware
import type { MiddlewareHandler } from 'hono';

export const securityHeaders: MiddlewareHandler = (c, next) => {
  return next().then(() => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('X-XSS-Protection', '1; mode=block');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none';");
    c.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  });
};