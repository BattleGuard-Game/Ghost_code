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
migrations/           0001_init.sql, 0002_auth_schema_updates.sql, 0003_oauth_recovery.sql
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

## Security notes

- Sessions: 160-bit random tokens; only SHA-256 hashes stored; `HttpOnly; Secure; SameSite=Lax` cookie; sliding expiry with absolute maximum.
- OTPs: 6 digits, HMAC-SHA256 at rest, 10-minute TTL, max 5 attempts, constant-time comparison, new OTP invalidates the old.
- Rate limiting: per-IP, per-endpoint (in-memory dev limiter; Durable Object / Cloudflare Rate Limiting in production). KV is never used for counters.
- PII: emails stored AES-256-GCM encrypted with per-record IVs and a `key_id` column for rotation; lookups go through the HMAC blind index.
- Email failover: only on `429`, `5xx`, network errors or timeouts — never on `400`/`422`.
- Disposable emails: blocklist in KV (updated hourly via cron from public source); MX check via DNS-over-HTTPS (non-blocking) for additional validation.
- Admin panel: hidden path is an extra layer only; real protection is Cloudflare Access + role checks + short-lived admin sessions. Failed admin checks return the same generic 404 as any missing page.

## Deployment

```bash
npx wrangler deploy --env production
```

`wrangler.toml` has dev / staging / production environments targeting `forum.omnighost.workers.dev`. Replace the `REPLACE_WITH_*` binding IDs after creating the D1 database, KV namespaces and R2 bucket in the Cloudflare dashboard.
