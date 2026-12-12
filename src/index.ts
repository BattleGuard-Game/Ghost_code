// OmniGhost Forum — Hono app entry
import { Hono } from 'hono';
import { csrf } from './security/csrf.js';
import { rateLimiter } from './security/ratelimiter.js';
import { securityHeaders } from './security/headers.js';
import { ADMIN_PATH } from './config.js';
import { DmRoom } from './durable/DmRoom.js';

// Create app with proper bindings type
type Bindings = {
  DB: D1Database;
  KVCache?: KVNamespace;
  DISPOSABLE?: KVNamespace;
  UPLOADS: R2Bucket;
};

const app = new Hono<{ Bindings: Bindings }>();

// --- Middleware ---

// Security headers
app.use('*', securityHeaders);

// CSRF protection
app.use('*', csrf);

// Rate limiting
app.use('*', rateLimiter);

// --- Health check ---
app.get('/health', (c) => c.json({ status: 'ok' }));

// --- Admin panel (hidden path, see AGENTS.md) ---
// Admin routes are protected by Cloudflare Access (see AGENTS.md section 9b)
// Real protection is the layers below, not the hidden path
if (ADMIN_PATH) {
  app.get(`/${ADMIN_PATH}/*`, (c) => c.text('Admin panel requires Cloudflare Access', 404));
  app.post(`/${ADMIN_PATH}/*`, (c) => c.text('Admin panel requires Cloudflare Access', 404));
}

// --- Auth routes ---
import authRoutes from './routes/auth.js';
app.route('/auth', authRoutes);

// --- OAuth routes (Google, GitHub) ---
import oauthRoutes from './routes/oauth.js';
app.route('/auth/oauth', oauthRoutes);

// --- API routes ---
import apiRoutes from './routes/api.js';
app.route('/api', apiRoutes);

// --- Forum routes ---
import forumRoutes from './routes/forum.js';
app.route('/', forumRoutes);

// --- DM routes ---
import dmRoutes from './routes/dm.js';
app.route('/dm', dmRoutes);

// --- Error handling ---
app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ error: 'Internal Server Error' }, 500);
});

// --- Not found ---
app.notFound((c) => {
  return c.json({ error: 'Not Found' }, 404);
});

export default app;

// --- Durable Objects ---
export { DmRoom } from './durable/DmRoom.js';

// --- Scheduled handlers (Cloudflare Cron Triggers) ---
// Exported for wrangler.toml cron triggers
// See https://developers.cloudflare.com/workers/platform/cron-triggers/
export { onScheduled } from './cron/disposable.js';