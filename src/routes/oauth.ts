// OAuth routes: start + callback for Google and GitHub (AGENTS.md §5).
// - state in a short-lived cookie, compared in constant time
// - PKCE code verifier (Google; GitHub OAuth Apps have no PKCE support)
// - link/create policy enforced here: verified provider emails only
// - identical error responses; structured logs carry only event classes
import { Hono } from 'hono';
import {
  createOAuthUser,
  describeOAuthError,
  fetchProfileGoogle,
  fetchProfileGitHub,
  findUserByOAuthAccount,
  findUserByEmailHash,
  generateCodeVerifier,
  generateState,
  getProviderConfig,
  linkOAuthAccount,
  makeGitHubClient,
  makeGoogleClient,
  type OAuthProvider,
  type OAuthEnv,
  GOOGLE_SCOPES,
  GITHUB_SCOPES,
} from '../auth/oauth.js';
import {
  buildClearOAuthCookies,
  buildOAuthStateCookie,
  buildOAuthVerifierCookie,
  getCookieValue,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
} from '../auth/cookies.js';
import { createSession } from '../auth/session.js';
import { constantTimeEqual } from '../security/crypto.js';
import { withRateLimit } from '../security/ratelimiter.js';
import { logAudit, requesterIp } from '../security/audit.js';

type Env = OAuthEnv;

const app = new Hono<{ Bindings: Env }>();

// Generic failure body — same shape for every OAuth failure (no enumeration,
// no provider detail leakage).
function oauthError(c: { json: (data: unknown, status: number) => Response }, message: string, status: number): Response {
  return c.json({ error: message }, status);
}

// Set multiple cookies on a response.
function withCookies(response: Response, cookies: string[]): Response {
  for (const cookie of cookies) response.headers.append('Set-Cookie', cookie);
  return response;
}

// --- Start flow: GET /auth/oauth/:provider ---------------------------------
app.get('/:provider{google|github}', withRateLimit('oauthStart'), async (c) => {
  const provider = c.req.param('provider') as OAuthProvider;
  const config = getProviderConfig(c, provider);
  if (!config) {
    return oauthError(c, 'OAuth is not configured', 503);
  }

  const state = generateState();
  const cookies: string[] = [buildOAuthStateCookie(state)];

  let authorizeURL: URL;
  if (provider === 'google') {
    // Google supports PKCE: generate a code verifier; Arctic's Google client
    // applies the S256 challenge automatically.
    const codeVerifier = generateCodeVerifier();
    cookies.push(buildOAuthVerifierCookie(codeVerifier));

    const client = makeGoogleClient(config);
    authorizeURL = client.createAuthorizationURL(state, codeVerifier, GOOGLE_SCOPES);
  } else {
    // GitHub OAuth Apps do not support PKCE; state protects the flow.
    const client = makeGitHubClient(config);
    authorizeURL = client.createAuthorizationURL(state, GITHUB_SCOPES);
  }

  const response = c.redirect(authorizeURL.toString(), 302);
  return withCookies(response, cookies);
});

// --- Callback: GET /auth/oauth/:provider/callback -------------------------
app.get('/:provider{google|github}/callback', withRateLimit('oauthCallback'), async (c) => {
  const provider = c.req.param('provider') as OAuthProvider;
  const config = getProviderConfig(c, provider);
  if (!config) {
    return oauthError(c, 'OAuth is not configured', 503);
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  const cookieHeader = c.req.header('Cookie');
  const storedState = getCookieValue(cookieHeader, OAUTH_STATE_COOKIE);
  const storedVerifier = getCookieValue(cookieHeader, OAUTH_VERIFIER_COOKIE);

  // Validate state before anything else (constant-time comparison).
  if (
    !code ||
    !state ||
    !storedState ||
    state.length !== storedState.length ||
    !constantTimeEqual(state, storedState) ||
    (provider === 'google' && !storedVerifier)
  ) {
    await logAudit(c.env, {
      event: 'auth.oauth.state_mismatch',
      ip: requesterIp(c.req.raw.headers),
      details: { provider },
    });
    return withCookies(
      oauthError(c, 'Invalid OAuth request', 400),
      buildClearOAuthCookies()
    );
  }

  try {
    if (provider === 'google') {
      // Google: validate with code verifier.
      const client = makeGoogleClient(config);
      const tokens = await client.validateAuthorizationCode(code, storedVerifier!);
      const profile = await fetchProfileGoogle(tokens.accessToken());
      if (!profile) {
        await logAudit(c.env, {
          event: 'auth.oauth.profile_failed',
          ip: requesterIp(c.req.raw.headers),
          details: { provider },
        });
        return withCookies(oauthError(c, 'OAuth sign-in failed', 401), buildClearOAuthCookies());
      }

      // Existing provider link -> straight to a session.
      const linked = await findUserByOAuthAccount(c, provider, profile.providerAccountId);
      if (linked) {
        await logAudit(c.env, {
          actorId: linked.id,
          event: 'auth.oauth.login',
          ip: requesterIp(c.req.raw.headers),
          details: { provider },
        });
        const sessionResponse = await createSession({ env: c.env }, profile.email);
        return withCookies(sessionResponse, buildClearOAuthCookies());
      }

      // No link yet. Link to an existing account ONLY for verified emails.
      if (profile.emailVerified) {
        const existing = await findUserByEmailHash(c, profile.email);
        if (existing) {
          await linkOAuthAccount(c, provider, profile.providerAccountId, existing.id);
          await logAudit(c.env, {
            actorId: existing.id,
            event: 'auth.oauth.link',
            ip: requesterIp(c.req.raw.headers),
            details: { provider },
          });
          const sessionResponse = await createSession({ env: c.env }, profile.email);
          return withCookies(sessionResponse, buildClearOAuthCookies());
        }
      }

      // Brand new account: require a verified provider email.
      if (!profile.emailVerified) {
        await logAudit(c.env, {
          event: 'auth.oauth.unverified_email',
          ip: requesterIp(c.req.raw.headers),
          details: { provider },
        });
        return withCookies(
          oauthError(
            c,
            'Your provider email is not verified. Verify it with the provider or use email code sign-in.',
            403
          ),
          buildClearOAuthCookies()
        );
      }

      const created = await createOAuthUser(c, profile.email);
      await linkOAuthAccount(c, provider, profile.providerAccountId, created.id);
      await logAudit(c.env, {
        actorId: created.id,
        event: 'auth.oauth.register',
        ip: requesterIp(c.req.raw.headers),
        details: { provider },
      });
      const sessionResponse = await createSession({ env: c.env }, profile.email);
      return withCookies(sessionResponse, buildClearOAuthCookies());

    } else {
      // GitHub: validate without code verifier.
      const client = makeGitHubClient(config);
      const tokens = await client.validateAuthorizationCode(code);
      const profile = await fetchProfileGitHub(tokens.accessToken());
      if (!profile) {
        await logAudit(c.env, {
          event: 'auth.oauth.profile_failed',
          ip: requesterIp(c.req.raw.headers),
          details: { provider },
        });
        return withCookies(oauthError(c, 'OAuth sign-in failed', 401), buildClearOAuthCookies());
      }

      // Existing provider link -> straight to a session.
      const linked = await findUserByOAuthAccount(c, provider, profile.providerAccountId);
      if (linked) {
        await logAudit(c.env, {
          actorId: linked.id,
          event: 'auth.oauth.login',
          ip: requesterIp(c.req.raw.headers),
          details: { provider },
        });
        const sessionResponse = await createSession({ env: c.env }, profile.email);
        return withCookies(sessionResponse, buildClearOAuthCookies());
      }

      // No link yet. Link to an existing account ONLY for verified emails.
      if (profile.emailVerified) {
        const existing = await findUserByEmailHash(c, profile.email);
        if (existing) {
          await linkOAuthAccount(c, provider, profile.providerAccountId, existing.id);
          await logAudit(c.env, {
            actorId: existing.id,
            event: 'auth.oauth.link',
            ip: requesterIp(c.req.raw.headers),
            details: { provider },
          });
          const sessionResponse = await createSession({ env: c.env }, profile.email);
          return withCookies(sessionResponse, buildClearOAuthCookies());
        }
      }

      // Brand new account: require a verified provider email.
      if (!profile.emailVerified) {
        await logAudit(c.env, {
          event: 'auth.oauth.unverified_email',
          ip: requesterIp(c.req.raw.headers),
          details: { provider },
        });
        return withCookies(
          oauthError(
            c,
            'Your provider email is not verified. Verify it with the provider or use email code sign-in.',
            403
          ),
          buildClearOAuthCookies()
        );
      }

      const created = await createOAuthUser(c, profile.email);
      await linkOAuthAccount(c, provider, profile.providerAccountId, created.id);
      await logAudit(c.env, {
        actorId: created.id,
        event: 'auth.oauth.register',
        ip: requesterIp(c.req.raw.headers),
        details: { provider },
      });
      const sessionResponse = await createSession({ env: c.env }, profile.email);
      return withCookies(sessionResponse, buildClearOAuthCookies());
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'auth.oauth.exchange_failed',
        error_class: describeOAuthError(err),
        provider,
      })
    );
    await logAudit(c.env, {
      event: 'auth.oauth.exchange_failed',
      ip: requesterIp(c.req.raw.headers),
      details: { provider, error_class: describeOAuthError(err) },
    });
    return withCookies(oauthError(c, 'OAuth sign-in failed', 401), buildClearOAuthCookies());
  }
});

// Note on sessions: createSession() sets the session cookie on the response it
// returns; the OAuth flow cookies are cleared on the same response.
export default app;