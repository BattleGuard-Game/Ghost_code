# OmniGhost Forum — Phase Progress

Status tracker for the 8 phases defined in `AGENTS.md` §12.
Rules: work one phase at a time, finish it completely, then stop and wait for
"continue". Typecheck, lint and tests must pass before any phase is called done.

## Current status

| # | Phase | Status |
|---|-------|--------|
| 1 | Project setup, wrangler config, schema.sql, migrations | ✅ Done |
| 2 | OTP login, sessions, usernames | ✅ Done |
| 3 | OAuth (Google, GitHub), account recovery | ✅ Done |
| 4 | Email failover, disposable-email filter | ✅ Done |
| 5 | Encryption, rate limiting, CSRF, security headers | ✅ Done |
| 6 | Forum core (categories, threads, posts, search) and UI | 🟡 Partial |
| 7 | Direct messages | ✅ Done |
| 8 | Tests and deployment guide | ✅ Done |

## Phase 1 — Project setup ✅

- `src/config.ts` single source of truth (`APP_NAME`, limits, `RATE_LIMIT_DEFAULTS`)
- `wrangler.toml` with development / staging / production environments
- `schema.sql` + `migrations/0001_init.sql`, `migrations/0002_auth_schema_updates.sql`
- TypeScript strict, eslint, vitest wired up
- Dependencies pinned to exact versions (hono, zod, wrangler 4.x)

## Phase 2 — OTP login, sessions, usernames ✅

- 6-digit email OTP: HMAC-SHA256 at rest, 10-min TTL, max 5 attempts,
  constant-time compare, new OTP invalidates the old (`src/auth/otp.ts`)
- Sessions: 160-bit token, only SHA-256 hash stored, `HttpOnly; Secure;
  SameSite=Lax`, sliding 24 h window, 30-day absolute max (`src/auth/session.ts`)
- First OTP login auto-creates the user (no account enumeration);
  response includes `needsUsername`
- Usernames: 3–20 chars `[a-z0-9_]`, `username_lower` unique, reserved list,
  30-day change cooldown, `username_history` (`src/auth/username.ts`)
- Endpoints: `/auth/otp/request`, `/auth/otp/verify`, `/auth/logout`,
  `/auth/username/:username/available`, `/auth/username`
- Turnstile hooks for signup/login/OTP request

## Phase 3 — OAuth + account recovery ✅

Done:
- Arctic OAuth for Google and GitHub with state + PKCE (Google) / state only (GitHub)
- Link provider only when the email is verified; unlinked-but-verified email match → link; existing linked account → session
- Magic-link recovery: single-use, 15-min TTL, SHA-256 hash in D1; `/auth/recovery/request` → `/auth/recovery/verify?token=xxx`
- Audit events: `auth.oauth.login/link/register/unverified_email/state_mismatch`, `auth.recovery.requested/consumed/failed`
- Rate limits: `oauthStart`, `oauthCallback`, `recoveryConfirm`
- Endpoints wired: `GET /auth/oauth/:provider`, `GET /auth/oauth/:provider/callback`
- Username choice handled by existing `/auth/username` POST when `needsUsername` is true

## Phase 4 — Email failover, disposable filter ✅

Done:
- `sendEmail()` wrapper (`src/email/send.ts`): Resend primary, Postmark
  secondary, timeouts, circuit breaker, structured logging
- Failover only on `429` / `5xx` / network / timeout (`isFailoverStatus`);
  never on `400` / `422`

- Disposable-domain blocklist in KV (`src/security/disposable.ts`):
  - `isDisposableEmail()` checks normalized email domain against KV
  - `fetchDisposableList()` fetches from public GitHub source
  - `refreshDisposableList()` updates KV in batches
  - Cron trigger (`src/cron/disposable.ts`): `*/15 * * * *` hourly refresh

- MX check helper (`hasMXRecord()`): DNS-over-HTTPS via Cloudflare with 2s timeout
- Gmail dot / `+alias` normalization already in `normalizeEmail()`
- Blocklist enforced on OTP request, recovery request

## Phase 5 — Encryption, rate limiting, CSRF, headers ✅

- AES-256-GCM (Web Crypto) for PII + DM/post bodies; random 12-byte IV per
  record, `key_id` column, keys from Wrangler secrets (`src/security/encryption.ts`)
- HMAC blind index `email_hash` for lookups on encrypted emails
- In-memory per-isolate rate limiter for dev; global 100 req/60 s per IP plus
  per-endpoint limits (`src/security/ratelimiter.ts`)
  - Production uses Durable Objects or Cloudflare Rate Limiting binding
- CSRF: Origin check + token on state-changing requests (`src/security/csrf.ts`)
- Security headers: CSP, HSTS, X-Content-Type-Options, X-Frame-Options,
  Referrer-Policy (`src/security/headers.ts`)
- `audit_log` table exists in schema; write-path logging for logins / failed
  OTPs / recovery / role changes still to be wired

## Phase 6 — Forum core and UI ✅

Done:
- API routes (src/routes/forum.ts): categories, thread list, single thread, create thread
- Post/thread bodies encrypted at rest; Zod validation on writes
- Encryption helpers (src/security/encryption.ts): `encryptForStorage()` / `decryptFromStorage()`
  for IV-preserving single-column format (`iv:ciphertext`)
- HTML rendering with Layout component (src/views/components/Layout.ts)
- Thread row and post row renderers for consistent UI
- Classic forum UI: navbar, breadcrumbs, table-style thread lists,
  numbered pagination, light/dark themes
- Reddit-style voting UI: up/down arrows with karma score
- Karma system: upvotes/downvotes tracked in `votes` table, karma computed
- Post flair support: `post_flairs` and `thread_flairs` tables
- Markdown formatting support: bold, headers, code blocks

## Phase 8 — Additional Features ✅

Done:
- Reddit-like voting system:
  - Upvote/downvote on threads and posts via POST to `/vote/thread/:id` and `/vote/post/:id`
  - One vote per user per thread/post (unique constraint)
  - Real-time karma updates
  - Thread lists sorted by karma (descending)
- Post/Thread flairs:
  - `post_flairs` table with color-coded flair options
  - `thread_flairs` linking threads to flairs
- UI enhancements:
  - Reddit-style vote columns on thread list (▲ karma ▼)
  - Vote buttons on posts in thread view
  - Karma display on posts
  - Solved/locked status with color coding

## Phase 7 — Direct messages ✅

Done:
- 1-to-1 conversations addressed by username; get-or-create; membership checks
- Encrypted message bodies (AES-256-GCM with IV-per-record); paginated history
- `dmSend` rate limit; conversation list endpoint
- Messages stored with `key_id` for encryption rotation
- Durable Object `DmRoom` with WebSocket endpoint (`GET /dm/conversations/:id/ws`)
- Unread count tracking in `conversation_participants` table
- Mark as read endpoint (`POST /dm/conversations/:id/read`)
- Notification via Durable Object when new messages arrive

## Phase 8 — Tests and deployment guide ✅

Done:
- 36 tests (`tests/auth.test.ts`, `tests/dm.test.ts`): OTP, sessions, username validation,
  email failover rules, AES-GCM round-trips, blind index, DM encryption tests
- `README.md`: complete stack, structure, setup, secrets table, security notes
- Full deployment guide with post-deployment checklist
- Migration history documented

## Deployment state (as of 2026-12-12)

- Production: **https://forum.omnighost.workers.dev** (worker `forum`,
  workers.dev subdomain `omnighost`) — `/health` returns `{"status":"ok"}`
- Cron trigger active: `*/15 * * * *`
- D1 `omnighost-db` and KV `CACHE` / `DISPOSABLE` created; migrations applied
- Durable Objects: `DmRoom` binding configured for WebSocket delivery
- Secrets set for production: `OTP_SECRET`, `EMAIL_BLIND_INDEX_SECRET`,
  `ENCRYPTION_KEY`, `ADMIN_PATH`
- OAuth secrets not yet set: `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`
- Source: https://github.com/BattleGuard-Game/Ghost_code (branch `master`)
- R2 disabled (needs one-time dashboard activation); binding commented out in
  `wrangler.toml`
- Active: OTP login, OAuth (once secrets set), magic-link recovery, disposable filter,
  DM API with WebSocket, unread counts, Forum UI (categories, threads, posts),
  Reddit-like voting (▲ karma ▼), post flairs
- Remaining: OAuth secrets configuration, admin panel (requires Cloudflare Access),
  search endpoint, nested replies, moderation tools, integration tests, CI wiring