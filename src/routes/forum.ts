// Forum routes - categories, threads, posts
import { Hono } from 'hono';
import { z } from 'zod';
import { verifySession } from '../auth/session.js';
import { getSessionCookie } from '../auth/cookies.js';
import { encryptString } from '../security/encryption.js';

type Env = {
  DB: D1Database;
  EMAIL_BLIND_INDEX_SECRET?: string;
  ENCRYPTION_KEY?: string;
};

const app = new Hono<{ Bindings: Env }>();

// Resolve the current user from the session cookie.
async function currentUser(
  c: { req: { header: (name: string) => string | undefined }; env: Env }
): Promise<{ userId: string; username: string | null } | null> {
  const token = getSessionCookie(c.req.header('Cookie'));
  if (!token) return null;
  const user = await verifySession({ env: c.env }, token);
  if (!user) return null;
  return { userId: user.userId, username: user.username };
}

// Categories list
app.get('/categories', async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT id, slug, name, description FROM categories ORDER BY name`
  ).all<{ id: string; slug: string; name: string; description: string | null }>();
  return c.json(result.results ?? []);
});

// Thread list for a category
app.get('/:categorySlug/threads', async (c) => {
  const categorySlug = c.req.param('categorySlug');

  const result = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.created_at, t.locked, t.solved,
            u.username AS author,
            COUNT(p.id) AS replies
     FROM threads t
     JOIN users u ON t.author_id = u.id
     LEFT JOIN posts p ON t.id = p.thread_id
     WHERE t.category_id = (SELECT id FROM categories WHERE slug = ? LIMIT 1)
     GROUP BY t.id
     ORDER BY t.created_at DESC
     LIMIT 50`
  )
    .bind(categorySlug)
    .all<{
      id: string;
      title: string;
      created_at: string;
      locked: number;
      solved: number;
      author: string;
      replies: number;
    }>();

  return c.json(result.results ?? []);
});

// Single thread with its posts
app.get('/thread/:id', async (c) => {
  const threadId = c.req.param('id');

  const thread = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.created_at, t.locked, t.solved, u.username AS author
     FROM threads t
     JOIN users u ON t.author_id = u.id
     WHERE t.id = ?`
  )
    .bind(threadId)
    .first<{
      id: string;
      title: string;
      created_at: string;
      locked: number;
      solved: number;
      author: string;
    }>();

  if (!thread) {
    return c.json({ error: 'Thread not found' }, 404);
  }

  const posts = await c.env.DB.prepare(
    `SELECT p.id, p.body, p.key_id, p.created_at, u.username AS author
     FROM posts p
     JOIN users u ON p.author_id = u.id
     WHERE p.thread_id = ?
     ORDER BY p.created_at ASC`
  )
    .bind(threadId)
    .all<{ id: string; body: string; key_id: string; created_at: string; author: string }>();

  return c.json({ thread, posts: posts.results ?? [] });
});

// Create a thread (requires auth and a chosen username)
const createThreadSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(50000),
});

app.post('/:categorySlug/threads', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  if (!user.username) {
    return c.json({ error: 'Choose a username before posting' }, 403);
  }

  const categorySlug = c.req.param('categorySlug');
  const parsed = createThreadSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'Invalid request' }, 400);
  }

  const db = c.env.DB;

  const category = await db
    .prepare(`SELECT id FROM categories WHERE slug = ? LIMIT 1`)
    .bind(categorySlug)
    .first<{ id: string }>();

  if (!category) {
    return c.json({ error: 'Category not found' }, 404);
  }

  // Encrypt the first post body (AES-256-GCM, per-record IV)
  const encryptionKey = c.env.ENCRYPTION_KEY;
  if (!encryptionKey) {
    console.error(JSON.stringify({ event: 'encryption_not_configured' }));
    return c.json({ error: 'Internal Server Error' }, 500);
  }
  const encrypted = await encryptString(encryptionKey, parsed.data.body);

  const threadId = crypto.randomUUID();
  const postId = crypto.randomUUID();

  await db.batch([
    db
      .prepare(
        `INSERT INTO threads (id, category_id, author_id, title) VALUES (?, ?, ?, ?)`
      )
      .bind(threadId, category.id, user.userId, parsed.data.title),
    db
      .prepare(
        `INSERT INTO posts (id, thread_id, author_id, body, key_id) VALUES (?, ?, ?, ?, ?)`
      )
      .bind(postId, threadId, user.userId, encrypted.ciphertext, encrypted.keyId),
  ]);

  return c.json({ id: threadId }, 201);
});

export default app;
