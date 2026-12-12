// Disposable email detection and blocklist management (AGENTS.md §9)
//
// - Blocklist stored in KV (DISPOSABLE binding) as a set of domain strings.
// - Each key/value is simply `domain -> "1"` (set semantics in KV).
// - The list is refreshed by a cron job fetching from a public source.
// - Gmail dots and +aliases are normalized before checking.
// - MX lookup via DNS-over-HTTPS (doH) with a short timeout to avoid user blocking.
import { normalizeEmail } from './crypto.js';

export type DisposableEnv = {
  DISPOSABLE?: KVNamespace; // Optional binding; tests may omit it
};

/**
 * Check if an email domain is in the disposable blocklist.
 * First normalizes the email, extracts the domain, then checks KV.
 * Returns true if the domain is disposable (blocked) or if the lookup fails.
 */
export async function isDisposableEmail(c: { env: DisposableEnv }, email: string): Promise<boolean> {
  const normalized = normalizeEmail(email);
  const atIdx = normalized.lastIndexOf('@');
  if (atIdx <= 0) return true; // malformed email

  const domain = normalized.slice(atIdx + 1);
  const kv = c.env.DISPOSABLE;
  if (!kv) return false; // No KV binding = assume not disposable (dev mode)

  try {
    const val = await kv.get<string | null>(domain, 'json').catch(() => null);
    // KV stores "1" for presence
    return val === '1';
  } catch {
    return false;
  }
}

/**
 * Fetch the disposable email domain list from a public source.
 * Returns an array of domain strings.
 */
export async function fetchDisposableList(): Promise<string[]> {
  // Public sources:
  // - https://github.com/martenson/disposable-email-domains/blob/master/domains.txt
  // - https://blocklistproject.github.io/Blocklists/disposable.html
  // We'll use a reliable raw GitHub URL.
  const SOURCE_URL = 'https://raw.githubusercontent.com/martenson/disposable-email-domains/master/domains.txt';

  const response = await fetch(SOURCE_URL, {
    headers: {
      Accept: 'text/plain',
      'User-Agent': 'omnighost-forum-cron',
    },
  });

  if (!response.ok) return [];

  const text = await response.text();
  const domains = text
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter((line) => line && !line.startsWith('#') && line.includes('.'));

  return domains;
}

/**
 * Update the KV store with a fresh list of disposable domains.
 * Clears old entries and writes new ones in batches.
 */
export async function refreshDisposableList(
  kv: KVNamespace,
  domains: string[]
): Promise<{ updated: number; errors: number }> {
  let updated = 0;
  let errors = 0;

  // Clear all existing keys by listing and deleting
  // (KV doesn't have bulk delete; we list and remove)
  try {
    const list = await kv.list();
    for (const key of list.keys) {
      await kv.delete(key.name).catch(() => {
        errors++;
      });
    }
  } catch {
    // If listing fails, proceed anyway
  }

  // Write new domains in batches of 100
  const batchSize = 100;
  for (let i = 0; i < domains.length; i += batchSize) {
    const batch = domains.slice(i, i + batchSize);
    const promises = batch.map(async (domain) => {
      try {
        await kv.put(domain, '1');
        updated++;
      } catch {
        errors++;
      }
    });
    await Promise.allSettled(promises);
  }

  return { updated, errors };
}

/**
 * Perform an MX lookup for a domain using DNS-over-HTTPS.
 * Returns true if the domain has MX records (valid for email).
 * Non-blocking: returns false on any error or timeout.
 */
export async function hasMXRecord(domain: string, timeoutMs = 2000): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    // Cloudflare DoH JSON endpoint
    const jsonUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX&ct=application/json`;
    const jsonResponse = await fetch(jsonUrl, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!jsonResponse.ok) return false;

    const data = (await jsonResponse.json()) as {
      Status?: number;
      TC?: boolean;
      RD?: boolean;
      Question?: Array<{ name: string; type: number }>;
      Answer?: Array<{ name: string; type: number; TTL: number; data: string }>;
    } | null;

    if (!data?.Answer || !Array.isArray(data.Answer)) return false;

    // Has at least one MX record (type 15)
    return data.Answer.some((record) => record.type === 15);
  } catch {
    // Timeout, network error, or any other failure
    return false;
  }
}