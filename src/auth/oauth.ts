// OAuth via Arctic (AGENTS.md §5): Google + GitHub, authorization code flow.
// - Always use `state` (CSRF) and PKCE where the provider supports it.
//   Google: PKCE + state. GitHub OAuth Apps do not support PKCE — state only
//   (Arctic's GitHub client reflects the provider's capability).
// - Link a provider to an existing forum account ONLY when the provider
//   reports the email as verified.
// - First login auto-creates the user (username chosen later, needsUsername).
// - No account enumeration in responses.
// - Arctic API confirmed via Context7 v3.7.0
// - Google scopes ["openid","email","profile"] + userinfo endpoint
//   https://openidconnect.googleapis.com/v1/userinfo (requires email_verified).
// - GitHub scopes ["read:user","user:email"] + /user and /emails (require verified email).
// - Invalid responses are identical regardless of whether a provider is configured
//   or whether an account exists — no account enumeration.
import { OAuth2RequestError, ArcticFetchError, GitHub, Google, generateCodeVerifier, generateState } from 'arctic';
import { APP_DOMAIN } from '../config.js';
import { emailBlindIndex, normalizeEmail } from '../security/crypto.js';
import { encryptForStorage } from '../security/encryption.js';

export type OAuthProvider = 'google' | 'github';

export type OAuthEnv = {
  DB: D1Database;
  APP_DOMAIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  EMAIL_BLIND_INDEX_SECRET?: string;
  ENCRYPTION_KEY?: string;
};

type Context = { env: OAuthEnv };

export const GOOGLE_SCOPES = ['openid', 'email', 'profile'];
export const GITHUB_SCOPES = ['read:user', 'user:email'];

// Redirect URI from the configured domain (overridable per environment).
export function buildRedirectURI(provider: OAuthProvider, appDomain?: string): string {
  const domain = appDomain ?? APP_DOMAIN;
  return `https://${domain}/auth/oauth/${provider}/callback`;
}

export type ProviderConfig = {
  clientId: string;
  clientSecret: string;
  redirectURI: string;
};

// Missing credentials -> null: routes answer "not configured" identically
// and never leak which provider is set up.
export function getProviderConfig(c: Context, provider: OAuthProvider): ProviderConfig | null {
  const redirectURI = buildRedirectURI(provider, c.env.APP_DOMAIN);
  if (provider === 'google') {
    if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) return null;
    return {
      clientId: c.env.GOOGLE_CLIENT_ID,
      clientSecret: c.env.GOOGLE_CLIENT_SECRET,
      redirectURI,
    };
  }
  if (!c.env.GITHUB_CLIENT_ID || !c.env.GITHUB_CLIENT_SECRET) return null;
  return {
    clientId: c.env.GITHUB_CLIENT_ID,
    clientSecret: c.env.GITHUB_CLIENT_SECRET,
    redirectURI,
  };
}

// --- Provider profiles -------------------------------------------------------
// Every profile returns a normalized email plus the provider's verification
// status; linking decisions depend on `emailVerified` being true.

export type ProviderProfile = {
  providerAccountId: string;
  email: string; // normalized
  emailVerified: boolean;
};

export async function fetchGoogleProfile(accessToken: string): Promise<ProviderProfile | null> {
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const data = (await response.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
  };
  if (!data.sub || !data.email) return null;
  return {
    providerAccountId: data.sub,
    email: normalizeEmail(data.email),
    emailVerified: data.email_verified === true,
  };
}

export async function fetchGitHubProfile(accessToken: string): Promise<ProviderProfile | null> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'omnighost-forum',
  };

  const userResponse = await fetch('https://api.github.com/user', { headers });
  if (!userResponse.ok) return null;
  const user = (await userResponse.json()) as { id?: number };

  const emailsResponse = await fetch('https://api.github.com/user/emails', { headers });
  if (!emailsResponse.ok) return null;
  const emails = (await emailsResponse.json()) as Array<{
    email: string;
    primary: boolean;
    verified: boolean;
  }>;

  if (!user.id || !Array.isArray(emails)) return null;

  const chosen = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
  if (!chosen) return null;

  return {
    providerAccountId: String(user.id),
    email: normalizeEmail(chosen.email),
    emailVerified: chosen.verified === true,
  };
}

// --- Account resolution ------------------------------------------------------

export type OAuthUserRow = {
  id: string;
  username: string | null;
};

// Existing link for this provider identity, if any.
export async function findUserByOAuthAccount(
  c: Context,
  provider: OAuthProvider,
  providerAccountId: string
): Promise<OAuthUserRow | null> {
  return c.env.DB
    .prepare(
      `SELECT u.id, u.username FROM oauth_accounts oa
       JOIN users u ON u.id = oa.user_id
       WHERE oa.provider = ? AND oa.provider_account_id = ? LIMIT 1`
    )
    .bind(provider, providerAccountId)
    .first<OAuthUserRow | null>();
}

// Forum user with this email, if any (HMAC blind index over the encrypted email).
export async function findUserByEmailHash(c: Context, email: string): Promise<OAuthUserRow | null> {
  const secret = c.env.EMAIL_BLIND_INDEX_SECRET;
  if (!secret) throw new Error('EMAIL_BLIND_INDEX_SECRET is not configured');
  const emailHash = await emailBlindIndex(secret, normalizeEmail(email));
  return c.env.DB
    .prepare(`SELECT id, username FROM users WHERE email_hash = ? LIMIT 1`)
    .bind(emailHash)
    .first<OAuthUserRow | null>();
}

// Link a verified provider identity to an existing forum user.
export async function linkOAuthAccount(
  c: Context,
  provider: OAuthProvider,
  providerAccountId: string,
  userId: string
): Promise<void> {
  await c.env.DB.prepare(
    `INSERT INTO oauth_accounts (provider, provider_account_id, user_id) VALUES (?, ?, ?)
     ON CONFLICT(provider, provider_account_id) DO NOTHING`
  )
    .bind(provider, providerAccountId, userId)
    .run();
}

// Create the user record on first OAuth login (username chosen later).
// Requires a verified provider email; the caller enforces this.
export async function createOAuthUser(
  c: Context,
  email: string
): Promise<OAuthUserRow> {
  const blindIndexSecret = c.env.EMAIL_BLIND_INDEX_SECRET;
  const encryptionKey = c.env.ENCRYPTION_KEY;
  if (!blindIndexSecret) throw new Error('EMAIL_BLIND_INDEX_SECRET is not configured');
  if (!encryptionKey) throw new Error('ENCRYPTION_KEY is not configured');

  const emailHash = await emailBlindIndex(blindIndexSecret, email);
  const stored = await encryptForStorage(encryptionKey, email);

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO users (id, username, username_lower, email_encrypted, email_key_id, email_hash, role)
     VALUES (?, NULL, NULL, ?, 'k1', ?, 'user')`
  )
    .bind(id, stored, emailHash)
    .run();

  return { id, username: null };
}

// Classify an exchange failure for logging without leaking provider details.
export function describeOAuthError(err: unknown): string {
  if (err instanceof OAuth2RequestError) return 'oauth2_request_error';
  if (err instanceof ArcticFetchError) return 'oauth_fetch_error';
  if (err instanceof Error) return 'oauth_unexpected_error';
  return 'oauth_unknown_error';
}

export { generateState, generateCodeVerifier };

// --- Start flow: instantiate per-provider clients ---------------------------

export function makeGoogleClient(config: ProviderConfig): Google {
  return new Google(config.clientId, config.clientSecret, config.redirectURI);
}

export function makeGitHubClient(config: ProviderConfig): GitHub {
  return new GitHub(config.clientId, config.clientSecret, config.redirectURI);
}

// --- Provider profile fetching (single-provider, no union) -----------------

export function fetchProfileGoogle(accessToken: string): Promise<ProviderProfile | null> {
  return fetchGoogleProfile(accessToken);
}

export function fetchProfileGitHub(accessToken: string): Promise<ProviderProfile | null> {
  return fetchGitHubProfile(accessToken);
}