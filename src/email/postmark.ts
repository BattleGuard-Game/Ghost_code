// Postmark provider (secondary)
import type { SendEmailInput } from './resend.js';

export interface PostmarkEmailResult {
  ok: boolean;
  status: number;
  provider: 'postmark';
  error?: string;
}

// Returns { ok, status, error }. Callers decide failover based on status class.
export async function sendViaPostmark(
  apiKey: string,
  input: SendEmailInput
): Promise<PostmarkEmailResult> {
  try {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        'X-Postmark-Server-Token': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        From: input.from,
        To: input.to,
        Subject: input.subject,
        TextBody: input.text,
        MessageStream: 'outbound',
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      return { ok: true, status: res.status, provider: 'postmark' };
    }

    const body = await res.text().catch(() => '');
    return { ok: false, status: res.status, provider: 'postmark', error: body.slice(0, 200) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      provider: 'postmark',
      error: err instanceof Error ? err.message.slice(0, 200) : 'network error',
    };
  }
}
