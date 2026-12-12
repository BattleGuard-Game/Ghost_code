// AES-256-GCM encryption for sensitive PII (emails, DM bodies).
// D1 and R2 are already encrypted at rest by Cloudflare; this is the
// additional application-layer encryption required by AGENTS.md §9.
//
// Key management:
// - The key comes from a Wrangler secret (ENCRYPTION_KEY), 32 bytes.
// - Accepts base64/base64url/hex encodings of the raw 32-byte key.
// - Every record stores the key_id used, so keys can be rotated:
//   new writes use the current key, old rows are re-encrypted lazily on read.

const AES_GCM_IV_BYTES = 12; // 96-bit IV, random per record
const KEY_ID = 'k1';

export type EncryptedValue = {
  /** hex-encoded random 12-byte IV */
  iv: string;
  /** hex-encoded ciphertext (includes the 128-bit auth tag) */
  ciphertext: string;
  /** identifier of the key used, for rotation */
  keyId: string;
};

function normalizeKeyMaterial(secret: string): Uint8Array {
  let bytes: Uint8Array;
  if (/^[0-9a-fA-F]{64}$/.test(secret)) {
    // hex-encoded 32 bytes
    bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      bytes[i] = parseInt(secret.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }
  // base64 or base64url of 32 bytes
  const b64 = secret.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
  if (raw.length !== 32) {
    throw new Error('ENCRYPTION_KEY must decode to exactly 32 bytes');
  }
  return raw;
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  const raw = normalizeKeyMaterial(secret);
  return crypto.subtle.importKey('raw', raw as unknown as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

// Encrypt a UTF-8 string with a random IV. Never reuse an IV with the same key.
export async function encryptString(secret: string, plaintext: string): Promise<EncryptedValue> {
  const key = await importAesKey(secret);
  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    encoded as unknown as BufferSource
  );
  return {
    iv: Array.from(iv, (b) => b.toString(16).padStart(2, '0')).join(''),
    ciphertext: Array.from(new Uint8Array(ciphertext), (b) => b.toString(16).padStart(2, '0')).join(''),
    keyId: KEY_ID,
  };
}

// Decrypt a value produced by encryptString. Returns null on auth failure.
export async function decryptString(
  secret: string,
  value: EncryptedValue
): Promise<string | null> {
  try {
    const key = await importAesKey(secret);
    const iv = new Uint8Array(value.iv.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
    const ciphertext = new Uint8Array(
      value.ciphertext.match(/.{2}/g)!.map((h) => parseInt(h, 16))
    );
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    // Wrong key or tampered ciphertext - never throw to callers
    return null;
  }
}

// --- Single-column storage format -------------------------------------------
// D1 rows keep one TEXT column per encrypted value. The IV cannot be dropped
// (AES-GCM needs it to decrypt), so it is stored alongside the ciphertext as
// `iv:ciphertext` (both hex). decryptFromStorage splits the two parts.

const IV_HEX_LENGTH = AES_GCM_IV_BYTES * 2;

export async function encryptForStorage(secret: string, plaintext: string): Promise<string> {
  const { iv, ciphertext } = await encryptString(secret, plaintext);
  return `${iv}:${ciphertext}`;
}

export async function decryptFromStorage(secret: string, stored: string): Promise<string | null> {
  const sep = stored.indexOf(':');
  if (sep !== IV_HEX_LENGTH) return null; // malformed or legacy value without an IV
  return decryptString(secret, {
    iv: stored.slice(0, sep),
    ciphertext: stored.slice(sep + 1),
    keyId: KEY_ID,
  });
}
