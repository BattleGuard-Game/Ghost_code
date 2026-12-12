// Auth routes - OTP login, sessions
import { Hono } from 'hono';
import { z } from 'zod';
import { generateOTP, verifyOTP } from '../auth/otp.js';
import {
  consumeRecoveryToken,
  requestRecoveryLink,
} from '../auth/recovery.js';
import {
  createSession,
  deleteSession,
  verifySessionToken,
} from '../auth/session.js';
import { checkUsernameAvailability, setUsername } from '../auth/username.js';
import {
  getSessionCookie,
  buildClearSessionCookie,
} from '../auth/cookies.js';
import { withRateLimit } from '../security/ratelimiter.js';
import { logAudit, requesterIp } from '../security/audit.js';
import { isDisposableEmail } from '../security/disposable.js';

type Env = {
  DB: D1Database;
  OTP_SECRET: string; // From wrangler secrets
  EMAIL_BLIND_INDEX_SECRET?: string;
  ENCRYPTION_KEY?: string;
  DISPOSABLE?: KVNamespace; // Optional binding for disposable email blocklist
};

const app = new Hono<{ Bindings: Env }>();

// --- OTP Request ---
const otpRequestSchema = z.object({
  email: z.string().email(),
  turnstileToken: z.string().optional(),
});

app.post('/otp/request', withRateLimit('otpRequest'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const result = otpRequestSchema.safeParse(body);

  if (!result.success) {
    return c.json({ error: 'Invalid request' }, 400);
  }

  const { email } = result.data;

  // Block disposable email addresses
  if (await isDisposableEmail({ env: c.env }, email)) {
    await logAudit(c.env, {
      event: 'auth.otp.request_blocked_disposable',
      ip: requesterIp(c.req.raw.headers),
    });
    return c.json({ message: 'OTP sent' });
  }

  try {
    await generateOTP({ env: c.env }, email);
    // Response is identical whether email exists or not (no enumeration)
    return c.json({ message: 'OTP sent' });
  } catch (error) {
    console.error('OTP request error:', error);
    // Same response as success - never reveal whether the email exists
    return c.json({ message: 'OTP sent' });
  }
});

// --- OTP Verify ---
const otpVerifySchema = z.object({
  email: z.string().email(),
  otp: z.string().length(6),
});

app.post('/otp/verify', withRateLimit('otpVerify'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const result = otpVerifySchema.safeParse(body);

  if (!result.success) {
    return c.json({ error: 'Invalid request' }, 400);
  }

  const { email, otp } = result.data;

  try {
    const valid = await verifyOTP({ env: c.env }, email, otp);
    if (!valid) {
      return c.json({ error: 'Invalid or expired OTP' }, 401);
    }

    return await createSession({ env: c.env }, email);
  } catch (error) {
    console.error('OTP verify error:', error);
    return c.json({ error: 'Invalid or expired OTP' }, 401);
  }
});

// --- Account Recovery: request magic link (recovery ONLY, never login) ---
const recoveryRequestSchema = z.object({
  email: z.string().email(),
  turnstileToken: z.string().optional(),
});

app.post('/recovery/request', withRateLimit('recoveryRequest'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const result = recoveryRequestSchema.safeParse(body);

  // Identical response for invalid input, unknown email and send failure.
  const genericResponse = () =>
    c.json({ message: 'If that email has an account, a recovery link has been sent' });

  if (!result.success) {
    return genericResponse();
  }

  const email = result.data.email;

  // Block disposable email addresses
  if (await isDisposableEmail({ env: c.env }, email)) {
    await logAudit(c.env, {
      event: 'auth.recovery.request_blocked_disposable',
      ip: requesterIp(c.req.raw.headers),
    });
    return genericResponse(); // Identical response, no enumeration
  }

  try {
    const { delivered } = await requestRecoveryLink({ env: c.env }, email);
    await logAudit(c.env, {
      event: 'auth.recovery.requested',
      ip: requesterIp(c.req.raw.headers),
      details: { delivered },
    });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // send failure or unknown email — still send identical response
  }

  return genericResponse();
});

// --- Account Recovery: consume magic link (GET, single use, 15 min TTL) ---
app.get('/recovery/verify', withRateLimit('recoveryConfirm'), async (c) => {
  const token = c.req.query('token') ?? '';

  const consumed = await consumeRecoveryToken({ env: c.env }, token).catch(() => null);
  if (!consumed) {
    await logAudit(c.env, {
      event: 'auth.recovery.failed',
      ip: requesterIp(c.req.raw.headers),
    });
    return c.json({ error: 'Invalid or expired recovery link' }, 400);
  }

  await logAudit(c.env, {
    actorId: consumed.userId,
    event: 'auth.recovery.consumed',
    ip: requesterIp(c.req.raw.headers),
  });

  // Recovery succeeded: issue a session (same shape as OTP verify).
  return await createSession({ env: c.env }, consumed.email);
});

// --- Logout ---
app.post('/logout', async (c) => {
  const sessionToken = getSessionCookie(c.req.header('Cookie'));
  if (sessionToken) {
    await deleteSession({ env: c.env }, sessionToken);
  }
  const response = c.json({ message: 'Logged out' });
  response.headers.set('Set-Cookie', buildClearSessionCookie());
  return response;
});

// --- Username Availability Check ---
app.get('/username/:username/available', withRateLimit('usernameCheck'), async (c) => {
  const username = c.req.param('username');
  const result = await checkUsernameAvailability({ env: c.env }, username);
  return c.json(result);
});

// --- Set Username (first-time choice, e.g. after OAuth login) ---
const usernameSetSchema = z.object({
  username: z.string().regex(/^[a-z0-9_]{3,20}$/i),
});

app.post('/username', async (c) => {
  const body = await c.req.json().catch(() => null);
  const result = usernameSetSchema.safeParse(body);

  if (!result.success) {
    return c.json({ error: 'Invalid username' }, 400);
  }

  // The session cookie identifies the user
  const sessionToken = getSessionCookie(c.req.header('Cookie'));
  if (!sessionToken) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  // Resolve the session to a user id
  const userId = await verifySessionToken({ env: c.env }, sessionToken);
  if (!userId) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const success = await setUsername({ env: c.env }, userId, result.data.username);
  if (!success) {
    return c.json({ error: 'Username unavailable' }, 409);
  }

  return c.json({ message: 'Username set' });
});

export default app;
