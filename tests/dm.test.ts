import { describe, it, expect } from 'vitest';
import { encryptForStorage, decryptFromStorage } from '../src/security/encryption.js';
import { withRateLimit } from '../src/security/ratelimiter.js';
import { RATE_LIMIT_DEFAULTS } from '../src/config.js';

describe('Direct Messages Tests', () => {
  describe('DM encryption (AGENTS.md §9)', () => {
    const KEY = 'a'.repeat(64); // Same 32-byte key as other tests

    it('encryptForStorage produces iv:ciphertext format', async () => {
      const plaintext = 'Hello, this is a private DM message';
      const stored = await encryptForStorage(KEY, plaintext);
      
      // Should be a single string with colon separator
      expect(typeof stored).toBe('string');
      
      // IV should be 24 hex chars (12 bytes)
      const [iv, ciphertext] = stored.split(':');
      expect(iv).toHaveLength(24);
      expect(iv.match(/^[0-9a-f]+$/)).not.toBeNull();
      
      // Ciphertext includes auth tag
      expect(ciphertext.length).toBeGreaterThan(0);
    });

    it('decryptFromStorage recovers original message', async () => {
      const plaintext = 'Secret DM content';
      const encrypted = await encryptForStorage(KEY, plaintext);
      const decrypted = await decryptFromStorage(KEY, encrypted);
      
      expect(decrypted).toBe(plaintext);
    });

    it('produces different ciphertext for same message (random IV)', async () => {
      const plaintext = 'same message';
      const enc1 = await encryptForStorage(KEY, plaintext);
      const enc2 = await encryptForStorage(KEY, plaintext);
      
      expect(enc1).not.toBe(enc2);
    });

    it('returns null when decrypting with wrong key', async () => {
      const encrypted = await encryptForStorage(KEY, 'secret');
      const wrongKey = 'b'.repeat(64);
      const decrypted = await decryptFromStorage(wrongKey, encrypted);
      
      expect(decrypted).toBeNull();
    });

    it('returns null for malformed stored value', async () => {
      const badStored = 'not-valid-format';
      const decrypted = await decryptFromStorage(KEY, badStored);
      
      expect(decrypted).toBeNull();
    });
  });

  describe('DM rate limits (AGENTS.md §5)', () => {
    it('includes dmSend in rate limit defaults', () => {
      expect(RATE_LIMIT_DEFAULTS).toHaveProperty('dmSend');
    });

    it('dmSend has reasonable limits', () => {
      expect(RATE_LIMIT_DEFAULTS.dmSend.limit).toBe(10);
      expect(RATE_LIMIT_DEFAULTS.dmSend.windowSec).toBe(60);
    });
  });

  describe('Message format validation', () => {
    it('withRateLimit returns a middleware function', () => {
      const middleware = withRateLimit('dmSend');
      expect(typeof middleware).toBe('function');
    });
  });
});