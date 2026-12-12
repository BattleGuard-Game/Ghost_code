// Post flair management (Reddit-style flairs)

// Get all flairs
export async function getFlairs(env: { DB: D1Database }): Promise<Array<{ id: string; name: string; description: string | null; color: string | null }>> {
  const result = await env.DB.prepare(
    `SELECT id, name, description, color FROM post_flairs ORDER BY name`
  ).all<{ id: string; name: string; description: string | null; color: string | null }>();
  return result.results ?? [];
}

// Create a flair (moderator/admin only)
export async function createFlair(
  env: { DB: D1Database },
  name: string,
  description: string | null,
  color: string | null
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO post_flairs (id, name, description, color) VALUES (?, ?, ?, ?)`
  )
    .bind(id, name, description, color)
    .run();
  return { id };
}

// Get flair for a thread
export async function getThreadFlair(
  env: { DB: D1Database },
  threadId: string
): Promise<{ id: string; name: string; description: string | null; color: string | null } | null> {
  const result = await env.DB.prepare(
    `SELECT f.id, f.name, f.description, f.color 
     FROM thread_flairs tf
     JOIN post_flairs f ON tf.flair_id = f.id
     WHERE tf.thread_id = ?`
  )
    .bind(threadId)
    .first<{ id: string; name: string; description: string | null; color: string | null }>();
  return result;
}

// Assign flair to thread
export async function assignThreadFlair(
  env: { DB: D1Database },
  threadId: string,
  flairId: string
): Promise<void> {
  // Check flair exists
  const flair = await env.DB.prepare(
    `SELECT id FROM post_flairs WHERE id = ?`
  )
    .bind(flairId)
    .first<{ id: string }>();

  if (!flair) return;

  // Insert or replace flair assignment
  await env.DB.prepare(
    `INSERT OR REPLACE INTO thread_flairs (thread_id, flair_id) VALUES (?, ?)`
  )
    .bind(threadId, flairId)
    .run();
}

// Remove flair from thread
export async function removeThreadFlair(env: { DB: D1Database }, threadId: string): Promise<void> {
  await env.DB.prepare(
    `DELETE FROM thread_flairs WHERE thread_id = ?`
  )
    .bind(threadId)
    .run();
}