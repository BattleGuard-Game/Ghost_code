// sendEmail() — the only entry point for sending email.
// Routes must never call Resend or Postmark directly.
//
// Failover rules (AGENTS.md §8):
//   Fail over to the secondary ONLY on 429, 5xx, network errors or timeouts.
//   Do NOT fail over on 400 or 422 (permanent request errors).
// Timeouts + simple circuit breaker + structured logging (no OTPs, tokens or PII logged).
import { APP_NAME, SENDER_EMAIL } from '../config.js';
import { sendViaResend, type SendEmailInput } from './resend.js';
import { sendViaPostmark } from './postmark.js';

type EmailEnv = {
  RESEND_API_KEY?: string;
  POSTMARK_API_KEY?: string;
};

interface SendEmailOptions extends SendEmailInput {
  // Logical template name for logging/metrics only; never logged with content
  template?: string;
}

// --- Simple circuit breaker (per isolate, in-memory; safe for a breaker) ---
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 60_000;

const breaker = {
  failures: 0,
  openedAt: 0,
};

function breakerOpen(): boolean {
  if (breaker.failures < BREAKER_THRESHOLD) return false;
  if (Date.now() - breaker.openedAt > BREAKER_COOLDOWN_MS) {
    // Half-open: allow one attempt through
    breaker.failures = BREAKER_THRESHOLD - 1;
    return false;
  }
  return true;
}

function recordFailure() {
  breaker.failures += 1;
  breaker.openedAt = Date.now();
}

function recordSuccess() {
  breaker.failures = 0;
  breaker.openedAt = 0;
}

// Failover is allowed only for these status classes.
// Exported so tests and other callers share one definition.
export function isFailoverStatus(status: number): boolean {
  return status === 429 || status === 0 || (status >= 500 && status <= 599);
}

export async function sendEmail(
  env: EmailEnv,
  options: SendEmailOptions
): Promise<{ sent: boolean; provider: string | null }> {
  const input: SendEmailInput = {
    to: options.to,
    subject: options.subject,
    text: options.text,
    from: options.from ?? `${APP_NAME} <${SENDER_EMAIL}>`,
  };

  // A provider failing must not fail the user request — all errors are caught here.
  try {
    // Primary: Resend
    if (env.RESEND_API_KEY && !breakerOpen()) {
      const result = await sendViaResend(env.RESEND_API_KEY, input);
      if (result.ok) {
        recordSuccess();
        return { sent: true, provider: 'resend' };
      }
      if (!isFailoverStatus(result.status)) {
        // 400/422 etc: permanent error, do not fail over
        console.error(
          JSON.stringify({ event: 'email_send_failed', provider: 'resend', status: result.status, template: options.template })
        );
        return { sent: false, provider: 'resend' };
      }
      console.warn(
        JSON.stringify({ event: 'email_failover', from: 'resend', status: result.status, template: options.template })
      );
      recordFailure();
    }

    // Secondary: Postmark
    if (env.POSTMARK_API_KEY) {
      const result = await sendViaPostmark(env.POSTMARK_API_KEY, input);
      if (result.ok) {
        recordSuccess();
        return { sent: true, provider: 'postmark' };
      }
      console.error(
        JSON.stringify({ event: 'email_send_failed', provider: 'postmark', status: result.status, template: options.template })
      );
      if (isFailoverStatus(result.status)) recordFailure();
      return { sent: false, provider: 'postmark' };
    }

    // No provider configured (e.g. local dev without secrets)
    console.warn(JSON.stringify({ event: 'email_not_configured', template: options.template }));
    return { sent: false, provider: null };
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'email_send_error',
        template: options.template,
        error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
      })
    );
    return { sent: false, provider: null };
  }
}
