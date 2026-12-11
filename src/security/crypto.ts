// Crypto helpers built on Web Crypto (Workers-compatible).
// - SHA-256 for session token / magic link hashing
// - HMAC-SHA256 keyed with server secrets for OTP hashing and the email blind index
// - constant-time comparison

export function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return toHex(digest);
}

export async function hmacHex(key: string, data: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data));
  return toHex(signature);
}

// Constant-time comparison of two hex strings of equal length semantics
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// Normalize an email for the blind index: lowercase, strip +aliases,
// collapse Gmail/Googlemail dots. This is only for lookup, never stored raw.
export function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) return trimmed;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return `${local.split('+')[0].replace(/\./g, '')}@${domain}`;
  }
  return trimmed;
}

// HMAC blind index for email lookups (encrypted emails cannot be queried directly)
export async function emailBlindIndex(secret: string, email: string): Promise<string> {
  return hmacHex(secret, normalizeEmail(email));
}
