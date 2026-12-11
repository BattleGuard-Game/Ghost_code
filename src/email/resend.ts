// Resend provider (primary)
export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  from?: string;
}

export interface SendEmailResult {
  ok: boolean;
  status: number;
  provider: 'resend';
  error?: string;
}

// Returns { ok, status, error }. Callers decide failover based on status class.
export async function sendViaResend(
  apiKey: string,
  input: SendEmailInput
): Promise<SendEmailResult> {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      return { ok: true, status: res.status, provider: 'resend' };
    }

    const body = await res.text().catch(() => '');
    // Never log secrets or message bodies; only status and a short reason
    return { ok: false, status: res.status, provider: 'resend', error: body.slice(0, 200) };
  } catch (err) {
    // Network error or timeout — signal as status 0 so the wrapper may fail over
    return {
      ok: false,
      status: 0,
      provider: 'resend',
      error: err instanceof Error ? err.message.slice(0, 200) : 'network error',
    };
  }
}
