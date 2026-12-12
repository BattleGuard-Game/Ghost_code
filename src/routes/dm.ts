// Direct messages routes (1-to-1, addressed by username)
import { Hono } from 'hono';
import { z } from 'zod';
import { verifySession } from '../auth/session.js';
import { getSessionCookie } from '../auth/cookies.js';
import { encryptForStorage } from '../security/encryption.js';
import { withRateLimit } from '../security/ratelimiter.js';

type Env = {
  DB: D1Database;
  ENCRYPTION_KEY: string;
  DmRoom: DurableObjectNamespace;
};

const app = new Hono<{ Bindings: Env }>();

// Resolve the current user from the session cookie.
// Returns null for missing, invalid or expired sessions.
async function currentUser(
  c: { req: { header: (name: string) => string | undefined }; env: Env }
): Promise<{ userId: string; username: string | null } | null> {
  const token = getSessionCookie(c.req.header('Cookie'));
  if (!token) return null;
  const user = await verifySession({ env: c.env }, token);
  if (!user) return null;
  return { userId: user.userId, username: user.username };
}

// List conversations for the current user
app.get('/conversations', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);

  const result = await c.env.DB.prepare(
    `SELECT c.id, c.created_at, COALESCE(u.unread_count, 0) AS unread_count, other.username AS other_user
     FROM conversations c
     JOIN conversation_participants cp ON c.id = cp.conversation_id
     JOIN conversation_participants cp_other ON cp_other.conversation_id = c.id AND cp_other.user_id != cp.user_id
     JOIN users other ON other.id = cp_other.user_id
     LEFT JOIN (
       SELECT conversation_id, unread_count 
       FROM conversation_participants 
       WHERE user_id = ?
     ) u ON u.conversation_id = c.id
     WHERE cp.user_id = ?
     ORDER BY c.created_at DESC`
  )
    .bind(user.userId, user.userId)
    .all<{ id: string; created_at: string; other_user: string; unread_count: number }>();

  return c.json(result.results ?? []);
});

// Get or create a conversation with a username
app.post('/conversations/:username', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);

  const username = c.req.param('username').toLowerCase();
  const db = c.env.DB;

  // Find target user by username (case-insensitive)
  const target = await db
    .prepare(`SELECT id FROM users WHERE username_lower = ? LIMIT 1`)
    .bind(username)
    .first<{ id: string }>();

  if (!target) {
    return c.json({ error: 'User not found' }, 404);
  }
  if (target.id === user.userId) {
    return c.json({ error: 'Cannot start a conversation with yourself' }, 400);
  }

  // Check if a conversation already exists between the two
  const existing = await db
    .prepare(
      `SELECT c.id
       FROM conversations c
       JOIN conversation_participants cp1 ON cp1.conversation_id = c.id
       JOIN conversation_participants cp2 ON cp2.conversation_id = c.id
       WHERE cp1.user_id = ? AND cp2.user_id = ?
       LIMIT 1`
    )
    .bind(user.userId, target.id)
    .first<{ id: string }>();

  if (existing) {
    return c.json({ id: existing.id });
  }

  // Create the conversation and both participants atomically
  const conversationId = crypto.randomUUID();
  await db.batch([
    db.prepare(`INSERT INTO conversations (id) VALUES (?)`).bind(conversationId),
    db
      .prepare(`INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)`)
      .bind(conversationId, user.userId),
    db
      .prepare(`INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?)`)
      .bind(conversationId, target.id),
  ]);

  return c.json({ id: conversationId }, 201);
});

// Send a message
const sendMessageSchema = z.object({
  body: z.string().min(1).max(10000),
});

app.post('/conversations/:id/messages', withRateLimit('dmSend'), async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);

  const conversationId = c.req.param('id');
  const parsed = sendMessageSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'Invalid message' }, 400);
  }

  const db = c.env.DB;

  // Membership check
  const participant = await db
    .prepare(
      `SELECT conversation_id FROM conversation_participants
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(conversationId, user.userId)
    .first();

  if (!participant) {
    return c.json({ error: 'Not a participant' }, 403);
  }

  // Encrypt the body at the application layer (AES-256-GCM, per-record IV)
  const encryptionKey = c.env.ENCRYPTION_KEY;
  if (!encryptionKey) {
    console.error(JSON.stringify({ event: 'encryption_not_configured' }));
    return c.json({ error: 'Internal Server Error' }, 500);
  }
  const encryptedBody = await encryptForStorage(encryptionKey, parsed.data.body);

  const messageId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, body, key_id)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(messageId, conversationId, user.userId, encryptedBody, 'k1')
    .run();

  // Increment unread count for the other participant
  await db
    .prepare(
      `UPDATE conversation_participants 
       SET unread_count = COALESCE(unread_count, 0) + 1
       WHERE conversation_id = ? AND user_id != ?`
    )
    .bind(conversationId, user.userId)
    .run();

  // Notify via WebSocket if the other participant is connected
    try {
      const stub = c.env.DmRoom.idFromName(conversationId);
      // Fetch the DO to trigger notification in its alarm handler
      await c.env.DmRoom.get(stub).fetch(new Request('localhost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'notify', messageId })
      }));
    } catch (e) {
      // DO may not exist or not be bound in dev
    }

    return c.json({ id: messageId }, 201);
});

// Get messages (paginated, newest first)
app.get('/conversations/:id/messages', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);

  const conversationId = c.req.param('id');
  const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '50', 10) || 50, 1), 200);
  const offset = Math.max(parseInt(c.req.query('offset') || '0', 10) || 0, 0);

  // Membership check
  const participant = await c.env.DB
    .prepare(
      `SELECT conversation_id FROM conversation_participants
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(conversationId, user.userId)
    .first();

  if (!participant) {
    return c.json({ error: 'Not a participant' }, 403);
  }

  const messages = await c.env.DB.prepare(
    `SELECT m.id, m.body, m.created_at, u.username AS sender
     FROM messages m
     JOIN users u ON m.sender_id = u.id
     WHERE m.conversation_id = ?
     ORDER BY m.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(conversationId, limit, offset)
    .all<{ id: string; body: string; created_at: string; sender: string }>();

  // Reset unread count for this conversation
  await c.env.DB
    .prepare(
      `UPDATE conversation_participants 
       SET unread_count = 0, last_read_at = CURRENT_TIMESTAMP
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(conversationId, user.userId)
    .run();

  return c.json(messages.results ?? []);
});

// WebSocket endpoint for real-time DM delivery
app.get('/conversations/:id/ws', async (c) => {
  const user = await currentUser(c);
  if (!user) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  const conversationId = c.req.param('id');
  const db = c.env.DB;

  // Verify user is a participant
  const participant = await db
    .prepare(
      `SELECT conversation_id FROM conversation_participants
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(conversationId, user.userId)
    .first();

  if (!participant) {
    return c.json({ error: 'Not a participant' }, 403);
  }

  // Get the Durable Object for this conversation
  const stub = c.env.DmRoom.idFromName(conversationId);

  // Upgrade to WebSocket
  const wsPair = new WebSocketPair();
  const [ws1, ws2] = [wsPair[0], wsPair[1]];

  ws2.accept();

  // Forward WebSocket messages to the DO
  ws2.addEventListener('message', (event) => {
    try {
      const data = JSON.parse(event.data as string);
      // Forward to DO via get(stub).fetch()
      c.env.DmRoom.get(stub).fetch(new Request('localhost', {
        method: 'POST',
        body: JSON.stringify(data)
      }));
    } catch (e) {
      // Ignore malformed messages
    }
  });

  ws2.addEventListener('close', () => {
    // DO will handle cleanup
  });

  return new Response(null, { status: 101, webSocket: ws1 });
});

// Mark conversation as read
app.post('/conversations/:id/read', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);

  const conversationId = c.req.param('id');
  const db = c.env.DB;

  // Verify user is a participant
  const participant = await db
    .prepare(
      `SELECT conversation_id FROM conversation_participants
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(conversationId, user.userId)
    .first();

  if (!participant) {
    return c.json({ error: 'Not a participant' }, 403);
  }

  await db
    .prepare(
      `UPDATE conversation_participants 
       SET unread_count = 0, last_read_at = CURRENT_TIMESTAMP
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(conversationId, user.userId)
    .run();

  return c.json({ success: true });
});

export default app;