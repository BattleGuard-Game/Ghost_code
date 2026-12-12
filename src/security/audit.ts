// Audit log helper (AGENTS.md §9).
// Records logins, failed logins, recovery events, role changes and moderation.
// NEVER log OTPs, tokens, session values, decrypted PII or raw emails here.

export type AuditEnv = {
  DB: D1Database;
};

export type AuditEntry = {
  // Authenticated actor, when one exists (null for anonymous attempts)
  actorId?: string | null;
  // Machine-readable event name, e.g. 'auth.login.otp.success'
  event: string;
  // Requester IP (CF-Connecting-IP), if available
  ip?: string | null;
  // Structured, PII-free context (provider name, outcome, reason class)
  details?: Record<string, string | number | boolean>;
};

// Fire-and-forget audit write: must never break the request it observes.
export async function logAudit(env: AuditEnv, entry: AuditEntry): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_log (id, actor_id, event, ip, details) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        entry.actorId ?? null,
        entry.event,
        entry.ip ?? null,
        entry.details ? JSON.stringify(entry.details) : null
      )
      .run();
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'audit_write_failed',
        audit_event: entry.event,
        error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
      })
    );
  }
}

// Extract the requester IP the same way everywhere.
export function requesterIp(headers: Headers): string | null {
  return headers.get('CF-Connecting-IP') ?? headers.get('X-Forwarded-For') ?? null;
}
