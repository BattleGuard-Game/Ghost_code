// Cookie helpers for the session cookie.

export const SESSION_COOKIE = 'session';

// Extract the session token from a Cookie header, or null.
export function getSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return match ? match[1] : null;
}

// Build a Set-Cookie value for the session cookie.
// HttpOnly, Secure, SameSite=Lax per AGENTS.md section 5.
export function buildSessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

// Build a Set-Cookie value that clears the session cookie.
export function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

// --- OAuth flow cookies (state + PKCE verifier) ------------------------------
// Short-lived, HttpOnly, Secure, SameSite=Lax (sent on the top-level GET
// redirect back from the provider), scoped to the OAuth path.
export const OAUTH_STATE_COOKIE = 'og_oauth_state';
export const OAUTH_VERIFIER_COOKIE = 'og_oauth_verifier';

export const OAUTH_STATE_COOKIE_MAX_AGE = 600; // 10 minutes, matches flow duration

function buildOAuthCookie(name: string, value: string): string {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/auth/oauth; Max-Age=${OAUTH_STATE_COOKIE_MAX_AGE}`;
}

export function buildOAuthStateCookie(state: string): string {
  return buildOAuthCookie(OAUTH_STATE_COOKIE, state);
}

export function buildOAuthVerifierCookie(verifier: string): string {
  return buildOAuthCookie(OAUTH_VERIFIER_COOKIE, verifier);
}

function buildClearOAuthCookie(name: string): string {
  return `${name}=; HttpOnly; Secure; SameSite=Lax; Path=/auth/oauth; Max-Age=0`;
}

export function buildClearOAuthCookies(): string[] {
  return [buildClearOAuthCookie(OAUTH_STATE_COOKIE), buildClearOAuthCookie(OAUTH_VERIFIER_COOKIE)];
}

// Extract a named cookie value from a Cookie header, or null.
export function getCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? match[1] : null;
}
