// Vote tracking (Reddit-style upvotes/downvotes)
// AGENTS.md §10: votes for posts

// Get net karma for a thread (upvotes - downvotes)
export async function getThreadVoteCount(
  env: { DB: D1Database },
  threadId: string
): Promise<number> {
  const result = await env.DB.prepare(
    `SELECT COALESCE(SUM(vote_type), 0) as karma 
     FROM votes 
     WHERE thread_id = ?`
  )
    .bind(threadId)
    .first<{ karma: number }>();

  return result?.karma ?? 0;
}

// Get net karma for a post
export async function getPostVoteCount(
  env: { DB: D1Database },
  postId: string
): Promise<number> {
  const result = await env.DB.prepare(
    `SELECT COALESCE(SUM(vote_type), 0) as karma 
     FROM votes 
     WHERE post_id = ?`
  )
    .bind(postId)
    .first<{ karma: number }>();

  return result?.karma ?? 0;
}

// Get user's vote on a thread
export async function getUserThreadVote(
  env: { DB: D1Database },
  userId: string,
  threadId: string
): Promise<number | null> {
  const result = await env.DB.prepare(
    `SELECT vote_type FROM votes 
     WHERE user_id = ? AND thread_id = ?`
  )
    .bind(userId, threadId)
    .first<{ vote_type: number }>();

  return result?.vote_type ?? null;
}

// Get user's vote on a post
export async function getUserPostVote(
  env: { DB: D1Database },
  userId: string,
  postId: string
): Promise<number | null> {
  const result = await env.DB.prepare(
    `SELECT vote_type FROM votes 
     WHERE user_id = ? AND post_id = ?`
  )
    .bind(userId, postId)
    .first<{ vote_type: number }>();

  return result?.vote_type ?? null;
}

// Vote on a thread (upvote=1, downvote=-1)
export async function voteOnThread(
  env: { DB: D1Database },
  userId: string,
  threadId: string,
  voteType: number
): Promise<void> {
  const voteId = crypto.randomUUID();

  // Start transaction
  const now = Date.now();

  // Check if user already voted
  const existing = await env.DB.prepare(
    `SELECT id FROM votes WHERE user_id = ? AND thread_id = ?`
  )
    .bind(userId, threadId)
    .first<{ id: string }>();

  if (existing) {
    // First remove old vote from karma calculation
    const oldVote = await env.DB.prepare(
      `SELECT vote_type FROM votes WHERE id = ?`
    )
      .bind(existing.id)
      .first<{ vote_type: number }>();

    if (oldVote) {
      // Update the vote and karma in one batch
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE votes SET vote_type = ?, created_at = ? WHERE id = ?`
        ).bind(voteType, new Date(now).toISOString(), existing.id),
        env.DB.prepare(
          `UPDATE threads SET karma = COALESCE(karma, 0) + ? - ? 
           WHERE id = ?`
        ).bind(voteType, oldVote.vote_type, threadId),
      ]);
    }
  } else {
    // Insert new vote
    await env.DB
      .prepare(
        `INSERT INTO votes (id, user_id, thread_id, vote_type, created_at) 
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(voteId, userId, threadId, voteType, new Date(now).toISOString())
      .run();

    // Increment thread karma
    await env.DB.prepare(
      `UPDATE threads SET karma = COALESCE(karma, 0) + ? 
       WHERE id = ?`
    )
      .bind(voteType, threadId)
      .run();
  }
}

// Vote on a post (upvote=1, downvote=-1)
export async function voteOnPost(
  env: { DB: D1Database },
  userId: string,
  postId: string,
  voteType: number
): Promise<void> {
  const voteId = crypto.randomUUID();
  const now = Date.now();

  // Check if user already voted
  const existing = await env.DB.prepare(
    `SELECT id FROM votes WHERE user_id = ? AND post_id = ?`
  )
    .bind(userId, postId)
    .first<{ id: string }>();

  if (existing) {
    // First remove old vote from karma calculation
    const oldVote = await env.DB.prepare(
      `SELECT vote_type FROM votes WHERE id = ?`
    )
      .bind(existing.id)
      .first<{ vote_type: number }>();

    if (oldVote) {
      // Update the vote and karma in one batch
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE votes SET vote_type = ?, created_at = ? WHERE id = ?`
        ).bind(voteType, new Date(now).toISOString(), existing.id),
        env.DB.prepare(
          `UPDATE posts SET karma = COALESCE(karma, 0) + ? - ? 
           WHERE id = ?`
        ).bind(voteType, oldVote.vote_type, postId),
      ]);
    }
  } else {
    // Insert new vote
    await env.DB
      .prepare(
        `INSERT INTO votes (id, user_id, post_id, vote_type, created_at) 
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(voteId, userId, postId, voteType, new Date(now).toISOString())
      .run();

    // Increment post karma
    await env.DB.prepare(
      `UPDATE posts SET karma = COALESCE(karma, 0) + ? 
       WHERE id = ?`
    )
      .bind(voteType, postId)
      .run();
  }
}