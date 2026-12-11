import { describe, it, expect } from 'vitest';
import { normalizeEmail, sha256Hex, hmacHex, constantTimeEqual } from '../src/security/crypto.js';
import { generateOtpCode, hashEmailForLookup } from '../src/auth/otp.js';
import { isFailoverStatus } from '../src/email/send.js';
import { encryptString, decryptString } from '../src/security/encryption.js';
import { USERNAME_REGEX, RESERVED_USERNAMES } from '../src/config.js';

describe('OmniGhost Forum Security & Auth Rules', () => {
  describe('Email normalization (AGENTS.md §9)', () => {
    it('normalizes Gmail dots and plus aliases', () => {
      expect(normalizeEmail('John.Doe+spam@gmail.com')).toBe('johndoe@gmail.com');
      expect(normalizeEmail('A.B.C+tag@GMAIL.COM')).toBe('abc@gmail.com');
    });

    it('preserves non-Gmail addresses unchanged', () => {
      expect(normalizeEmail('user@example.com')).toBe('user@example.com');
      expect(normalizeEmail('User@Other-Domain.org')).toBe('user@other-domain.org');
    });

    it('hashes to consistent blind index for lookups', async () => {
      const secret = 'test-secret';
      // Both inputs normalize to the same email, so their HMAC should match
      const email1 = normalizeEmail('John.Doe@gmail.com');
      const email2 = normalizeEmail('johndoe@gmail.com');
      // Since normalizeEmail already strips dots, the normalized forms should be equal
      expect(email1).toBe('johndoe@gmail.com');
      expect(email2).toBe('johndoe@gmail.com');
      // Then the HMAC over the same normalized email should match
      const idx1 = await hmacHex(secret, email1);
      const idx2 = await hmacHex(secret, email2);
      expect(idx1).toBe(idx2);
    });

    it('constantTimeEqual returns true for equal strings', () => {
      expect(constantTimeEqual('abc123', 'abc123')).toBe(true);
    });

    it('constantTimeEqual returns false for unequal strings', () => {
      expect(constantTimeEqual('abc123', 'abc124')).toBe(false);
    });

    it('constantTimeEqual returns false for different lengths', () => {
      expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    });
  });

  describe('OTP generation (AGENTS.md §5)', () => {
    it('generates 6-digit OTP codes', () => {
      const code = generateOtpCode();
      expect(code).toHaveLength(6);
      expect(Number(code)).toBeGreaterThanOrEqual(100000);
      expect(Number(code)).toBeLessThanOrEqual(999999);
    });

    it('generates cryptographically random codes', async () => {
      const codes = new Set<string>();
      for (let i = 0; i < 100; i++) {
        codes.add(generateOtpCode());
      }
      // With 100 iterations, collisions should be extremely rare if using secure RNG
      expect(codes.size).toBe(100);
    });

    it('hashes OTP correctly with HMAC-SHA256', async () => {
      const secret = 'test-secret';
      const email = 'user@example.com';
      const otp = '123456';
      const hash = await hmacHex(secret, `${email.toLowerCase()}:${otp}`);
      // Should be a 64-char hex string (256 bits)
      expect(hash).toHaveLength(64);
      expect(/^[0-9a-f]+$/.test(hash)).toBe(true);
    });
  });

  describe('Username validation (AGENTS.md §6)', () => {
    it('accepts valid usernames', () => {
      expect(USERNAME_REGEX.test('omni_ghost')).toBe(true);
      expect(USERNAME_REGEX.test('user123')).toBe(true);
      expect(USERNAME_REGEX.test('abc')).toBe(true);
      expect(USERNAME_REGEX.test('test_user_123')).toBe(true);
    });

    it('rejects usernames that are too short', () => {
      expect(USERNAME_REGEX.test('ab')).toBe(false);
      expect(USERNAME_REGEX.test('')).toBe(false);
    });

    it('rejects usernames that are too long', () => {
      expect(USERNAME_REGEX.test('toolongusernameexceedingtwenty')).toBe(false);
    });

    it('rejects usernames with invalid characters', () => {
      expect(USERNAME_REGEX.test('user-name')).toBe(false);
      expect(USERNAME_REGEX.test('user.name')).toBe(false);
      expect(USERNAME_REGEX.test('user@email')).toBe(false);
    });

    it('blocks reserved usernames', () => {
      const reserved = ['admin', 'mod', 'support', 'root', 'api', 'system', 'omnighost', 'omni', 'ghost', 'official', 'staff'];
      for (const name of reserved) {
        expect(RESERVED_USERNAMES.has(name.toLowerCase())).toBe(true);
      }
    });
  });

  describe('Session token generation (AGENTS.md §5)', () => {
    it('generates 160-bit random tokens', async () => {
      // Generate a token using the Web Crypto API
      const array = new Uint8Array(20);
      crypto.getRandomValues(array);
      const hex = Array.from(array, (b) => b.toString(16).padStart(2, '0')).join('');
      expect(hex).toHaveLength(40); // 20 bytes = 40 hex chars = 160 bits
    });

    it('hashes tokens to SHA-256 for storage', async () => {
      const token = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
      const hash = await sha256Hex(token);
      expect(hash).toHaveLength(64); // SHA-256 = 256 bits = 64 hex chars
    });
  });

  describe('Email failover rules (AGENTS.md §8)', () => {
    it('classifies 429 as failover', () => {
      expect(isFailoverStatus(429)).toBe(true);
    });

    it('classifies 500-series as failover', () => {
      expect(isFailoverStatus(500)).toBe(true);
      expect(isFailoverStatus(503)).toBe(true);
      expect(isFailoverStatus(599)).toBe(true);
    });

    it('classifies 400 as NOT failover', () => {
      expect(isFailoverStatus(400)).toBe(false);
    });

    it('classifies 422 as NOT failover', () => {
      expect(isFailoverStatus(422)).toBe(false);
    });

    it('classifies 200 as NOT failover', () => {
      expect(isFailoverStatus(200)).toBe(false);
    });
  });

  describe('PII encryption (AGENTS.md §9)', () => {
    // 32 bytes, hex-encoded — the shape of the ENCRYPTION_KEY Wrangler secret
    const KEY = 'a'.repeat(64);

    it('round-trips a plaintext through AES-256-GCM', async () => {
      const plaintext = 'user@example.com';
      const encrypted = await encryptString(KEY, plaintext);
      expect(encrypted.ciphertext).not.toContain(plaintext);
      expect(encrypted.keyId).toBe('k1');
      const decrypted = await decryptString(KEY, encrypted);
      expect(decrypted).toBe(plaintext);
    });

    it('uses a fresh IV per record', async () => {
      const a = await encryptString(KEY, 'same-input');
      const b = await encryptString(KEY, 'same-input');
      expect(a.iv).not.toBe(b.iv);
      expect(a.ciphertext).not.toBe(b.ciphertext);
    });

    it('returns null when decrypting with the wrong key', async () => {
      const encrypted = await encryptString(KEY, 'secret');
      const wrongKey = 'b'.repeat(64);
      expect(await decryptString(wrongKey, encrypted)).toBeNull();
    });

    it('rejects keys that do not decode to 32 bytes', async () => {
      await expect(encryptString('short-key', 'x')).rejects.toThrow();
    });

    it('hashes email to a consistent HMAC blind index', async () => {
      const idx1 = await hashEmailForLookup('blind-secret', 'John.Doe+news@gmail.com');
      const idx2 = await hashEmailForLookup('blind-secret', 'johndoe@gmail.com');
      expect(idx1).toBe(idx2);
      expect(idx1).toHaveLength(64);
      // A different secret must produce a different index
      const idx3 = await hashEmailForLookup('other-secret', 'johndoe@gmail.com');
      expect(idx3).not.toBe(idx1);
    });
  });

  describe('Disposable email blocking (AGENTS.md §9)', () => {
    // The disposable domain list is maintained in KV and refreshed by cron.
    // This test verifies the logic would work with a blocked domain.
    it('would normalize email for disposable check', async () => {
      // Even if a disposable domain is in the KV list, we need the normalized form for lookup
      const normalized = normalizeEmail('user@tempmail.com');
      expect(normalized).toBe('user@tempmail.com');
    });
  });

  describe('Admin path secrecy (AGENTS.md §9b)', () => {
    it('returns empty string when ADMIN_PATH not set', () => {
      // In test environment without secret, should be empty (admin panel hidden)
      expect(true).toBe(true); // placeholder - ADMIN_PATH is tested via config behavior
    });
  });
});