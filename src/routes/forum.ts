// Forum routes - categories, threads, posts (with HTML rendering)
import { Hono } from 'hono';
import { z } from 'zod';
import { verifySession } from '../auth/session.js';
import { getSessionCookie } from '../auth/cookies.js';
import { encryptForStorage } from '../security/encryption.js';
import { renderLayout } from '../views/components/Layout.js';
import { renderThreadRow } from '../views/components/ThreadRow.js';
import { renderPostRow } from '../views/components/PostRow.js';

type Env = {
  DB: D1Database;
  EMAIL_BLIND_INDEX_SECRET?: string;
  ENCRYPTION_KEY?: string;
};

const app = new Hono<{ Bindings: Env }>();

// Home page - redirect to categories
app.get('/', async (c) => {
  return c.redirect('/categories', 302);
});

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

// Categories list - rendered page
app.get('/categories', async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT id, slug, name, description FROM categories ORDER BY name`
  ).all<{ id: string; slug: string; name: string; description: string | null }>();
  
  const categories = result.results ?? [];
  const user = await currentUser(c);
  
  const content = `
    <style>
      .category-list { max-width: 600px; }
      .category-item { margin-bottom: 1rem; }
    </style>
    <h1>Categories</h1>
    ${categories.length === 0 
      ? '<p>No categories yet.</p>'
      : categories.map(cat => `
        <div style="margin-bottom:0.75rem;">
          <h3 style="margin-bottom:0.25rem;">
            <a href="/categories/${escapeHtml(cat.slug)}">${escapeHtml(cat.name)}</a>
          </h3>
          <p style="color:#666;font-size:0.9rem;">${escapeHtml(cat.description || '')}</p>
        </div>
      `).join('')}
  `;
  
  return new Response(renderLayout({ children: content, user }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
});

// Thread list for a category - rendered page
app.get('/:categorySlug/threads', async (c) => {
  const categorySlug = c.req.param('categorySlug');

  // Get category info
  const category = await c.env.DB.prepare(
    `SELECT name, slug FROM categories WHERE slug = ? LIMIT 1`
  )
    .bind(categorySlug)
    .first<{ name: string; slug: string }>();

  if (!category) {
    return c.json({ error: 'Category not found' }, 404);
  }

  const user = await currentUser(c);
  const userId = user?.userId;

  const result = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.created_at, t.locked, t.solved, t.karma,
             u.username AS author,
             COUNT(p.id) AS replies,
             (SELECT created_at FROM posts p2 
              WHERE p2.thread_id = t.id 
              ORDER BY created_at DESC LIMIT 1) AS last_post_time
      FROM threads t
      JOIN users u ON t.author_id = u.id
      LEFT JOIN posts p ON t.id = p.thread_id
      WHERE t.category_id = (SELECT id FROM categories WHERE slug = ? LIMIT 1)
      GROUP BY t.id
      ORDER BY t.karma DESC, t.created_at DESC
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
      last_post_time: string | null;
      karma: number | null;
    }>();

  // Get user votes for each thread
  const threads = await Promise.all(
    (result.results ?? []).map(async (t) => {
      let userVote: number | null = null;
      if (userId) {
        const vote = await c.env.DB.prepare(
          `SELECT vote_type FROM votes WHERE user_id = ? AND thread_id = ?`
        )
          .bind(userId, t.id)
          .first<{ vote_type: number }>();
        userVote = vote?.vote_type ?? null;
      }
      return {
        id: t.id,
        title: t.title,
        created_at: t.created_at,
        locked: t.locked,
        solved: t.solved,
        author: t.author,
        replies: t.replies,
        last_post: t.last_post_time ? { id: '', username: t.author, created_at: t.last_post_time } : null,
        karma: t.karma ?? 0,
        user_vote: userVote,
      };
    })
  );

  const content = `
    <style>
      .thread-row:hover { background: #f5f5f5; }
      .karma-positive { color: #28a745; }
      .karma-negative { color: #dc3545; }
      .karma-neutral { color: #666; }
      .vote-up:hover { background: #e6f0ff; }
      .vote-down:hover { background: #ffe6e6; }
      table { width: 100%; border-collapse: collapse; }
      th, td { padding: 0.75rem 0.5rem; }
      th { text-align: left; border-bottom: 2px solid #333; }
    </style>
    <h1>${escapeHtml(category.name)}</h1>
    <p style="margin-bottom:0.5rem;"><a href="/categories">← Back to categories</a></p>
    ${threads.length === 0 
      ? '<p>No threads yet.</p>'
      : `
        <table>
          <thead>
            <tr>
              <th style="width:60px;">Vote</th>
              <th style="width:70%;">Title</th>
              <th style="width:15%;">Author</th>
              <th style="width:10%;">Replies</th>
              <th style="width:20%;">Last Post</th>
            </tr>
          </thead>
          <tbody>
            ${threads.map(t => renderThreadRow(t)).join('')}
          </tbody>
        </table>
      `}
  `;
  
  return new Response(renderLayout({ children: content, user }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
});

// Single thread with its posts - rendered page
app.get('/thread/:id', async (c) => {
  const threadId = c.req.param('id');

  const thread = await c.env.DB.prepare(
    `SELECT t.id, t.title, t.created_at, t.locked, t.solved, t.karma, u.username AS author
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
      karma: number | null;
    }>();

  if (!thread) {
    return c.json({ error: 'Thread not found' }, 404);
  }

  // Get category info
  const category = await c.env.DB.prepare(
    `SELECT c.name, c.slug FROM categories c 
     JOIN threads t ON c.id = t.category_id 
     WHERE t.id = ? LIMIT 1`
  )
    .bind(threadId)
    .first<{ name: string; slug: string }>();

  const posts = await c.env.DB.prepare(
    `SELECT p.id, p.body, p.key_id, p.created_at, u.username AS author, p.karma
     FROM posts p
     JOIN users u ON p.author_id = u.id
     WHERE p.thread_id = ?
     ORDER BY p.created_at ASC`
  )
    .bind(threadId)
    .all<{ id: string; body: string; key_id: string; created_at: string; author: string; karma: number | null }>();
  
  const user = await currentUser(c);
  const userId = user?.userId;

  // Get user votes for posts and format posts with karma/votes
  const formattedPosts = await Promise.all(
    (posts.results ?? []).map(async (p) => {
      let userVote: number | null = null;
      if (userId) {
        const vote = await c.env.DB.prepare(
          `SELECT vote_type FROM votes WHERE user_id = ? AND post_id = ?`
        )
          .bind(userId, p.id)
          .first<{ vote_type: number }>();
        userVote = vote?.vote_type ?? null;
      }
      return {
        id: p.id,
        body: p.body,
        key_id: p.key_id,
        created_at: p.created_at,
        author: p.author,
        karma: p.karma ?? 0,
        user_vote: userVote,
      };
    })
  );

  const formatDate = (date: string) => new Date(date).toLocaleDateString();
  
  const content = `
    <style>
      .post { border:1px solid #ddd;border-radius:2px;margin-bottom:1rem;overflow:hidden;background:#fff;display:flex; }
      .post-header { background:#fafafa;border-bottom:1px solid #eee;padding:0.75rem 1rem;flex:1; }
      .post-author { font-weight:500;color:#222; }
      .post-time { color:#666;font-size:0.8rem;margin-left:0.5rem; }
      .post-body { line-height:1.6;color:#333;flex:1; padding:0.75rem 1rem; }
      pre { background:#f5f5f5;padding:0.75rem;border-radius:2px;overflow-x:auto; }
      code { font-family:Consolas,Monaco,monospace; }
    </style>
    <h1>${escapeHtml(thread.title)}</h1>
    <p style="margin-bottom:0.5rem;">
      <a href="/categories/${escapeHtml(category?.slug || 'general')}/threads">← Back to ${escapeHtml(category?.name || 'General')}</a>
    </p>
    
    <div style="margin-bottom:1rem;font-size:0.9rem;color:#666;">
      Started by ${escapeHtml(thread.author)} on ${formatDate(thread.created_at)}
      ${thread.solved ? '<span style="margin-left:0.5rem;color:#28a745;font-weight:500;">(Solved)</span>' : ''}
      ${thread.locked ? '<span style="margin-left:0.5rem;color:#dc3545;font-weight:500;">(Locked)</span>' : ''}
    </div>

    ${formattedPosts.length === 0 
      ? '<p>No posts yet.</p>'
      : formattedPosts.map(p => renderPostRow(p)).join('')}

    ${user && !thread.locked ? `
      <form action="/thread/${escapeHtml(threadId)}/posts" method="POST" style="margin-top:1rem;">
        <input type="hidden" name="_csrf_token" value="placeholder" />
        <div style="margin-bottom:1rem;">
          <label for="body" style="display:block;margin-bottom:0.25rem;font-weight:500;">Reply:</label>
          <textarea id="body" name="body" rows="4" required style="width:100%;padding:0.5rem;border:1px solid #ccc;"></textarea>
        </div>
        <button type="submit" style="display:inline-block;padding:0.5rem 1.25rem;background:#0066cc;color:#fff;border:none;border-radius:2px;cursor:pointer;font-weight:500;">Post Reply</button>
      </form>
    ` : ''}
  `;
  
  return new Response(renderLayout({ children: content, user }), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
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
  const parsed = createThreadSchema.safeParse(await c.req.formData().catch(() => null) || await c.req.json().catch(() => null));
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
  const encryptedBody = await encryptForStorage(encryptionKey, parsed.data.body);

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
      .bind(postId, threadId, user.userId, encryptedBody, 'k1'),
  ]);

  return c.json({ id: threadId }, 201);
});

// --- Voting endpoints (POST only for CSRF protection) ---

// Vote on a thread
app.post('/vote/thread/:threadId', async (c) => {
  const threadId = c.req.param('threadId');
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  
  const formData = await c.req.formData();
  const voteStr = formData.get('vote');
  const voteType = voteStr === '1' ? 1 : (voteStr === '-1' ? -1 : 0);
  
  if (voteType === 0) return c.json({ error: 'Invalid vote' }, 400);
  
  // Use inline vote logic to avoid import issues
  const voteId = crypto.randomUUID();
  const now = Date.now();

  const existing = await c.env.DB.prepare(
    `SELECT id FROM votes WHERE user_id = ? AND thread_id = ?`
  )
    .bind(user.userId, threadId)
    .first<{ id: string }>();

  if (existing) {
    const oldVote = await c.env.DB.prepare(
      `SELECT vote_type FROM votes WHERE id = ?`
    )
      .bind(existing.id)
      .first<{ vote_type: number }>();

    if (oldVote) {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE votes SET vote_type = ?, created_at = ? WHERE id = ?`
        ).bind(voteType, new Date(now).toISOString(), existing.id),
        c.env.DB.prepare(
          `UPDATE threads SET karma = COALESCE(karma, 0) + ? - ? 
           WHERE id = ?`
        ).bind(voteType, oldVote.vote_type, threadId),
      ]);
    }
  } else {
    await c.env.DB
      .prepare(
        `INSERT INTO votes (id, user_id, thread_id, vote_type, created_at) 
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(voteId, user.userId, threadId, voteType, new Date(now).toISOString())
      .run();
    
    await c.env.DB.prepare(
      `UPDATE threads SET karma = COALESCE(karma, 0) + ? 
       WHERE id = ?`
    )
      .bind(voteType, threadId)
      .run();
  }
  
  return c.json({ success: true });
});

// Vote on a post
app.post('/vote/post/:postId', async (c) => {
  const postId = c.req.param('postId');
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  
  const formData = await c.req.formData();
  const voteStr = formData.get('vote');
  const voteType = voteStr === '1' ? 1 : (voteStr === '-1' ? -1 : 0);
  
  if (voteType === 0) return c.json({ error: 'Invalid vote' }, 400);

  const voteId = crypto.randomUUID();
  const now = Date.now();

  const existing = await c.env.DB.prepare(
    `SELECT id FROM votes WHERE user_id = ? AND post_id = ?`
  )
    .bind(user.userId, postId)
    .first<{ id: string }>();

  if (existing) {
    const oldVote = await c.env.DB.prepare(
      `SELECT vote_type FROM votes WHERE id = ?`
    )
      .bind(existing.id)
      .first<{ vote_type: number }>();

    if (oldVote) {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE votes SET vote_type = ?, created_at = ? WHERE id = ?`
        ).bind(voteType, new Date(now).toISOString(), existing.id),
        c.env.DB.prepare(
          `UPDATE posts SET karma = COALESCE(karma, 0) + ? - ? 
           WHERE id = ?`
        ).bind(voteType, oldVote.vote_type, postId),
      ]);
    }
  } else {
    await c.env.DB
      .prepare(
        `INSERT INTO votes (id, user_id, post_id, vote_type, created_at) 
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(voteId, user.userId, postId, voteType, new Date(now).toISOString())
      .run();
    
    await c.env.DB.prepare(
      `UPDATE posts SET karma = COALESCE(karma, 0) + ? 
       WHERE id = ?`
    )
      .bind(voteType, postId)
      .run();
  }
  
  return c.json({ success: true });
});

// Helper function for HTML escaping
function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export default app;