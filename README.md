# OmniGhost Forum

An XDA-style developer forum on Cloudflare Workers: categories, threads, markdown posts, full-text search, notifications, and 1-to-1 direct messages. Passwordless: users log in with a 6-digit email OTP.

## Stack

- **Runtime**: Cloudflare Workers, TypeScript (strict)
- **Routing**: Hono; server-rendered Hono JSX pages, minimal client JS
- **Database**: Cloudflare D1 (SQLite), migrations in `migrations/`
- **KV**: cache + disposable-domain blocklist only (never counters or OTP state)
- **R2**: uploads; **Durable Objects**: rate limiting + live DMs; **Cron**: cleanup
- **Email**: Resend (primary) with Postmark (secondary) failover
- **Auth**: custom sessions (Lucia guidance) + Arctic OAuth (Google, GitHub)

## Project structure

```
src/
  index.ts            Hono app entry, middleware wiring
  config.ts           APP_NAME, domains, limits (single source of truth)
  routes/             auth, forum, dm, api, oauth
  auth/               otp, session, username, cookies, recovery, oauth
  email/              sendEmail() wrapper, resend.ts, postmark.ts, templates
  security/           csrf, headers, ratelimiter, crypto, encryption, audit
  durable/            RateLimiter, DmRoom
  views/              JSX pages (forum UI phase)
  cron/               cleanup, disposable-list refresh
migrations/           0001_init.sql, 0002_auth_schema_updates.sql, 0003_oauth_recovery.sql, 0004_dm_unread.sql
schema.sql            current full schema (kept in sync with migrations)
tests/
wrangler.toml         dev / staging / production environments
```

## Setup

```bash
npm install
npm run dev          # wrangler dev on localhost:8787
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm test             # vitest
```

Apply migrations locally:

```bash
npx wrangler d1 migrations apply omnighost-db --local
```

## Secrets

Set via `wrangler secret put <name>` (never commit them):

| Secret | Purpose |
| --- | --- |
| `OTP_SECRET` | Key for HMAC-SHA256 OTP hashing (OTPs are never stored in plain text) |
| `EMAIL_BLIND_INDEX_SECRET` | Key for the HMAC email blind index (`email_hash` lookups on encrypted emails) |
| `ENCRYPTION_KEY` | 32-byte key (hex or base64) for AES-256-GCM encryption of PII and DM bodies |
| `ADMIN_PATH` | Random 128-bit (base64url) hidden admin path; rotatable without code changes |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID (enables Google OAuth login) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `GITHUB_CLIENT_ID` | GitHub OAuth App client ID (enables GitHub OAuth login) |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App client secret |
| `RESEND_API_KEY` | Resend API key for email delivery (primary provider) |
| `POSTMARK_API_KEY` | Postmark API key for email delivery (failover provider) |

For local dev, put the same names in `.dev.vars` (git-ignored).

### OAuth Setup

To enable Google or GitHub OAuth login, register an OAuth App:

- **Google**: Go to [Google Cloud Console > OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent) and create OAuth 2.0 credentials. Add `https://forum.omnighost.workers.dev/auth/oauth/google/callback` as an authorized redirect URI.

- **GitHub**: Go to [GitHub Settings > Developer Settings > OAuth Apps](https://github.com/settings/developers) and register a new OAuth App. Add `https://forum.omnighost.workers.dev/auth/oauth/github/callback` as the authorization callback URL.

### Recovery (Magic Link)

The recovery endpoint uses the same email infrastructure as OTP. When a recovery is requested, a 256-bit token (SHA-256 stored) is sent via email. The link is single-use and expires in 15 minutes.

### R2 Bucket (uploads)

R2 uploads are currently disabled (requires one-time activation in Cloudflare Dashboard). To enable:

1. In Cloudflare Dashboard, go to R2 → Create Bucket → `omnighost-uploads`
2. Uncomment the `[[r2_buckets]]` section in `wrangler.toml`
3. Set `UPLOADS` binding in all environments

## Security notes

- Sessions: 160-bit random tokens; only SHA-256 hashes stored; `HttpOnly; Secure; SameSite=Lax` cookie; sliding expiry with absolute maximum.
- OTPs: 6 digits, HMAC-SHA256 at rest, 10-minute TTL, max 5 attempts, constant-time comparison, new OTP invalidates the old.
- Rate limiting: per-IP, per-endpoint (in-memory dev limiter; Durable Object / Cloudflare Rate Limiting in production). KV is never used for counters.
- PII: emails stored AES-256-GCM encrypted with per-record IVs and a `key_id` column for rotation; lookups go through the HMAC blind index.
- Email failover: only on `429`, `5xx`, network errors or timeouts — never on `400`/`422`.
- Disposable emails: blocklist in KV (updated hourly via cron from public source); MX check via DNS-over-HTTPS (non-blocking) for additional validation.
- Admin panel: hidden path is an extra layer only; real protection is Cloudflare Access + role checks + short-lived admin sessions. Failed admin checks return the same generic 404 as any missing page.

## API Routes

### Auth

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/auth/otp/request` | Request a 6-digit OTP via email |
| `POST` | `/auth/otp/verify` | Verify OTP and create session |
| `POST` | `/auth/username` | Set username (on first login) |
| `GET` | `/auth/username/:username/available` | Check username availability |
| `POST` | `/auth/logout` | Log out (delete session) |
| `POST` | `/recovery/request` | Request magic link for recovery |
| `GET` | `/recovery/verify?token=xxx` | Consume recovery token |

### OAuth

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/auth/oauth/:provider` | Start OAuth flow (google, github) |
| `GET` | `/auth/oauth/:provider/callback` | OAuth callback |

### Forum

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/categories` | List all categories |
| `GET` | `/:categorySlug/threads` | Thread list for a category |
| `GET` | `/thread/:id` | Single thread with posts |
| `POST` | `/:categorySlug/threads` | Create new thread |

### Direct Messages

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/dm/conversations` | List conversations with unread counts |
| `POST` | `/dm/conversations/:username` | Get or create conversation |
| `POST` | `/dm/conversations/:id/messages` | Send encrypted message |
| `GET` | `/dm/conversations/:id/messages` | Get paginated messages (marks as read) |
| `GET` | `/dm/conversations/:id/ws` | WebSocket for real-time delivery |
| `POST` | `/dm/conversations/:id/read` | Mark conversation as read |

## Deployment

```bash
# Apply migration 0004 (unread_count column)
npx wrangler d1 migrations apply omnighost-db --env production

# Deploy
npx wrangler deploy --env production
```

**Post-deployment checklist:**

1. Set OAuth secrets:
   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler deploy --env production
   ```

2. If using the admin panel, set up Cloudflare Access on your domain and configure the `ADMIN_PATH` secret.

3. Verify services:
   - Health check: `curl https://forum.omnighost.workers.dev/health`
   - Cron trigger: Verify in Cloudflare dashboard (runs every 15 minutes)

4. Create R2 bucket (optional, for file uploads):
   - Cloudflare Dashboard → R2 → Create Bucket → `omnighost-uploads`
   - Uncomment R2 bindings in `wrangler.toml`

## Environment variables for local development

Create `.dev.vars` with required secrets:

```
OTP_SECRET=your-otp-secret-here
EMAIL_BLIND_INDEX_SECRET=your-email-blind-index-secret
ENCRYPTION_KEY=your-32-byte-hex-or-base64-key
ADMIN_PATH=your-admin-path
RESEND_API_KEY=your-resend-api-key
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GITHUB_CLIENT_ID=your-github-client-id
GITHUB_CLIENT_SECRET=your-github-client-secret
```

## Testing

```bash
# Run all tests
npm test

# Run specific test file
npx vitest run tests/auth.test.ts
npx vitest run tests/dm.test.ts
```

## Migration history

| Migration | Description |
|-----------|-------------|
| 0001 | Initial schema |
| 0002 | Auth schema updates (OTP, sessions, usernames) |
| 0003 | OAuth accounts + recovery tokens |
| 0004 | DM unread count tracking |