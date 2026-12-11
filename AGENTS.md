# AGENTS.md: OmniGhost Forum

Instructions for any AI coding agent working in this repository. Read this file fully before writing code. If something here conflicts with a request, stop and ask.

## 1. Project

**OmniGhost Forum** is an XDA-style developer forum where developers post problems, issues and discussions, and can message each other directly (1-to-1 DM). It is a big, content-first community site, not a chat app.

- App name, domain and sender email live in one config file (`src/config.ts`, `APP_NAME = "OmniGhost Forum"`). Never hardcode the name anywhere else.

## 2. Stack

- Runtime: Cloudflare Workers, TypeScript (strict mode)
- Routing: Hono. Pages: Hono JSX, server-rendered, minimal client JS. No heavy SPA framework.
- Database: Cloudflare D1 (SQLite). Migrations via `wrangler d1 migrations`. Never edit an applied migration; add a new one.
- KV: cache and the disposable-domain list only. Never use KV for counters, OTP attempts or anything that needs atomicity (it is eventually consistent).
- R2: uploads. Durable Objects: atomic rate limiting and real-time DMs. Cron Triggers: cleanup and list refresh. Turnstile: bot protection.
- Email: Resend (primary), Postmark (secondary).
- Auth: custom sessions following Lucia's published guidance, plus Arctic for OAuth (Google, GitHub). Lucia v3 is deprecated; do not install it.
- Validation: Zod on every endpoint.
- Use current stable versions of all libraries, pinned to exact versions. Do not add a dependency without saying why.

## 3. Repository layout

```
src/
  index.ts            Hono app entry, middleware wiring
  config.ts           APP_NAME, domains, limits (single source of truth)
  routes/             auth, users, forum, dm, admin
  auth/               sessions, otp, recovery, oauth, username
  email/              sendEmail() wrapper, resend.ts, postmark.ts, templates/
  security/           csrf, headers, ratelimit, turnstile, crypto, disposable
  db/                 queries, types
  durable/            RateLimiter, DmRoom
  views/              JSX pages and components
  cron/               cleanup, disposable-list refresh
migrations/           0001_init.sql, ...
schema.sql            current full schema (kept in sync with migrations)
wrangler.toml         dev / staging / production environments
tests/
AGENTS.md
README.md
```

Keep this structure. Propose changes before restructuring.

## 4. Commands

```
npm install
npm run dev                       # wrangler dev
npm run typecheck                 # tsc --noEmit
npm run lint
npm test                          # unit and integration tests
npx wrangler d1 migrations apply <DB> --local
npx wrangler deploy --env staging
```

Before finishing any task: typecheck, lint and tests must pass.

## 5. Authentication rules

- Primary login is a **6-digit email OTP**. No passwords.
- Store OTPs as **HMAC-SHA256 with a server secret**, never plain SHA-256 or plain text. TTL 10 minutes, max 5 attempts, constant-time comparison, a new OTP invalidates the old one. Attempt counters live in D1 or a Durable Object, not KV.
- Sessions: 160-bit random token, store only its SHA-256 hash in D1. Cookie is `HttpOnly; Secure; SameSite=Lax`. Sliding expiry with an absolute maximum. Rotate on login and privilege change. Revoke by deleting the row. Support "log out all devices".
- **Magic links are for account recovery only**, never normal login. Single-use, 15-minute TTL, stored as SHA-256 hash in D1.
- OAuth (Arctic): always use `state` and PKCE. Link a provider to an existing account only when the provider reports the email as verified.
- Auth responses must be identical whether or not the email exists (no account enumeration).

## 6. Usernames

- Required for every user; OAuth users choose one on first login.
- 3 to 20 characters, ASCII only: `a-z`, `0-9`, `_`.
- Case-insensitive uniqueness: `username_lower` column with a `UNIQUE` index.
- Reserved names blocked: admin, mod, support, root, api, system, omnighost, omni, ghost, official, staff.
- Change at most once per 30 days; old names kept in `username_history` and reserved for 90 days.
- The availability-check endpoint must be rate limited.
- Profile URL is `/u/{username}`. `@mentions` use the same names.

## 7. Direct messages

- 1-to-1 conversations addressed by username.
- Tables: `conversations`, `conversation_participants`, `messages`, with last-read tracking and unread counts.
- Real-time: WebSocket on a Durable Object per conversation. Messages are persisted in D1 with paginated history.
- Per-user setting for who can DM (everyone / nobody), block, report, and stricter rate limits for new accounts.
- Message bodies are encrypted at the application layer (see section 9).

## 8. Email delivery

- Always send through `sendEmail()`. Never call Resend or Postmark directly from routes.
- Fail over to the secondary **only** on `429`, `5xx`, network errors or timeouts. Do **not** fail over on `400` or `422`.
- Use timeouts, a simple circuit breaker and structured logging. One provider failing must not fail the user request.
- OTP and recovery emails use the sender name from `APP_NAME` and a plain-text, simple layout.

## 9. Security and privacy (non-negotiable)

- **Disposable emails**: block on registration, login and recovery. Blocklist in KV (one key per domain), refreshed by a Cron Trigger. MX check via DNS-over-HTTPS (Workers have no raw DNS). A DNS timeout must not block the user. Normalize Gmail dots and `+aliases`.
- **Encryption**: D1 and R2 are already encrypted at rest by Cloudflare. In addition, encrypt sensitive PII and DM bodies with AES-256-GCM (Web Crypto): random 12-byte IV per record, `key_id` column for rotation, keys from Wrangler secrets. Encrypted emails cannot be queried, so keep an HMAC blind index (`email_hash`) for lookups.
- **Rate limiting** by IP and by email on OTP request, OTP verify, recovery, username check and DM send. Use Durable Objects or the Cloudflare Rate Limiting binding.
- **CSRF**: Origin check plus token on all state-changing requests. Strict CORS.
- **Turnstile** on signup, login and OTP request.
- **Headers**: CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy.
- **Audit log** for logins, failed OTPs, recovery, role changes and moderation actions.
- **Uploads** to R2: validate size and MIME type, no public bucket, access via signed URLs.
- **Cron** purges expired OTPs, tokens and sessions.
- **Secrets** only via Wrangler secrets. Never commit secrets, `.dev.vars` or keys. Never log OTPs, tokens, session values or decrypted PII.
- All SQL uses bound parameters. No string-built queries.

## 9b. Admin panel protection

A hidden URL is only an extra layer. It is **never** the real protection. Real protection is the layers below, all required.

- **Hidden path**: serve the admin panel and admin API under an unguessable prefix, `/{ADMIN_PATH}/...`, where `ADMIN_PATH` is a random 128-bit value (base64url) stored as a Wrangler secret. It must be rotatable without a code change. Never hardcode it, log it, or put it in client JS, HTML, sitemap, `robots.txt`, error messages or redirects.
- **Invisible to scanners**: every admin request that fails any check returns the same generic `404` as a non-existent page, never `401` or `403`, with the same body, headers and similar timing. No admin links anywhere in the public UI.
- **Separate surface**: prefer a separate Worker on a separate subdomain (for example `ops.<domain>`) behind **Cloudflare Access** (Zero Trust) with email and identity-provider login. Cloudflare Access is the primary gate; the app-level checks below still apply.
- **Strong admin auth**: only users with role `admin` or `moderator`, verified server-side on every request, never from the client. Require a second factor (passkey/WebAuthn or TOTP) on top of the OTP login. Use a separate admin session cookie with a short idle timeout (15 to 30 minutes) and a short absolute lifetime, and re-authenticate for destructive actions.
- **Network limits**: optional IP allowlist or Cloudflare WAF rule for the admin path. Strict rate limiting and automatic temporary lockout on repeated failures.
- **Transport and headers**: HTTPS and HSTS only. Admin pages send `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, a strict CSP and `frame-ancestors 'none'`. Admin cookie is `HttpOnly; Secure; SameSite=Strict`.
- **CSRF and validation**: Origin check plus CSRF token on every admin request, Zod validation on every admin endpoint.
- **Audit log**: record every admin access attempt, success and failure, with actor, IP, path class and result. Alert on repeated failures. Never log the secret path itself.
- **No self-service escalation**: roles can only be granted by an existing admin, never through public endpoints. The first admin is created through a one-time CLI or migration seed, not a public route.

## 10. Forum features

Categories and sub-forums, threads, nested replies, markdown with syntax-highlighted code blocks, attachments, upvotes and downvotes, "Solved" marking, full-text search (D1 FTS5), notifications, reporting, moderation (lock, move, delete, ban, mute), roles (`user`, `moderator`, `admin`). Reputation and badges come last.

## 11. UI rules

The UI must look like a dense, classic, content-first forum (XDA Forums, Hacker News, Stack Overflow, classic phpBB). It must **not** look like a chat app or an AI-generated site.

- **Layout**: top navbar (logo, categories, search, login), breadcrumbs, sidebar, thread lists as tables (title, author, replies, views, last post), numbered pagination.
- **Shape**: `border-radius` 0 to 2px only. No squircles, pills or rounded cards.
- **Style**: flat, 1px borders. No gradients, glassmorphism, heavy shadows, blur or decorative animation.
- **Typography**: one system font stack, plain text. No decorative fonts, gradient text or emoji in the UI. Bold only for titles and headings.
- **Colors**: neutral background, one accent color, light and dark themes.
- **Copy**: plain functional labels. No hero section, no taglines, no marketing text.
- High information density, fully usable on mobile, accessible (contrast, keyboard navigation).

If unsure, choose the simpler option. Keep it simple.

## 12. How to work

1. Work in phases. Finish one completely, then stop and wait for "continue".
   1. Project setup, wrangler config (dev/staging/prod), `schema.sql`, migrations
   2. OTP login, sessions, usernames
   3. OAuth (Google, GitHub), account recovery
   4. Email failover, disposable-email filter
   5. Encryption, rate limiting, CSRF, security headers
   6. Forum core (categories, threads, posts, search) and UI
   7. Direct messages
   8. Tests and deployment guide
2. Show the project structure at the start of each phase and keep it current.
3. Write tests with the code: unit tests for auth, OTP, rate limiting, failover and encryption; integration tests for key flows.
4. Keep `schema.sql`, migrations and README in sync with every change.
5. Small, focused changes. No unrelated refactors.

## 13. Definition of done

- Complete, runnable code. No placeholders, no "implement later" stubs, no `TODO` in shipped paths.
- Typecheck, lint and tests pass.
- Security rules in section 9 are respected by the new code.
- README and `schema.sql` updated. New secrets or env vars documented.

## 14. Never do this

- Never install Lucia v3 or any deprecated library.
- Never store plain OTPs, plain session tokens or passwords.
- Never use KV for rate limits, counters or OTP attempts.
- Never reveal whether an email or account exists.
- Never use magic links for normal login.
- Never fail over email on 400 or 422.
- Never hardcode the app name, secrets or keys.
- Never rely on a hidden admin URL as the only protection.
- Never answer failed admin requests with 401 or 403; always the generic 404.
- Never expose the admin path in client code, `robots.txt`, sitemap, logs or errors.
- Never add rounded, gradient, glass or emoji-styled UI.
- Never skip a phase gate or stub out a feature.
