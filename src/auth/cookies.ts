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
