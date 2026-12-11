// Auth routes - OTP login, sessions
import { Hono } from 'hono';
import { z } from 'zod';
import { generateOTP, verifyOTP } from '../auth/otp.js';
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

type Env = {
  DB: D1Database;
  OTP_SECRET: string; // From wrangler secrets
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
