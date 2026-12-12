// Thread component for Reddit-style thread list with voting
type ThreadRow = {
  id: string;
  title: string;
  created_at: string;
  locked: number;
  solved: number;
  author: string;
  replies: number;
  last_post: {
    id: string;
    username: string;
    created_at: string;
  } | null;
  karma?: number; // Reddit-style upvote karma
  user_vote?: number | null; // Current user's vote: 1, -1, or null
};

export function renderThreadRow(thread: ThreadRow): string {
  const karma = thread.karma ?? 0;
  const formatDate = (date: string) => new Date(date).toLocaleDateString();
  
  // Karma styling - positive in green, negative in red
  const karmaClass = karma > 0 ? 'karma-positive' : (karma < 0 ? 'karma-negative' : 'karma-neutral');
  
  return (
    `<tr class="thread-row" style="border-bottom:1px solid #eee;">
      <td style="padding:0.75rem 0.5rem;vertical-align:top;">
        <div style="display:flex;align-items:flex-start;gap:0.5rem;">
          <!-- Vote button -->
          <form action="/vote/thread/${escapeHtml(thread.id)}" method="POST" style="display:flex;flex-direction:column;align-items:center;gap:0.25rem;margin:0;">
            <input type="hidden" name="_csrf_token" value="placeholder" />
            <button type="submit" name="vote" value="1" class="vote-up" style="background:#eee;border:1px solid #ccc;border-radius:0 0 2px 0;width:24px;height:24px;font-size:14px;line-height:1;font-weight:bold;color:${thread.user_vote === 1 ? '#0066cc' : '#666'};cursor:pointer;">▲</button>
            <span class="karma-score" style="font-size:1.25rem;font-weight:500;color:${karmaClass};line-height:1;">${karma}</span>
            <button type="submit" name="vote" value="-1" class="vote-down" style="background:#eee;border:1px solid #ccc;border-radius:0 2px 0 0;width:24px;height:24px;font-size:14px;line-height:1;font-weight:bold;color:${thread.user_vote === -1 ? '#cc0000' : '#666'};cursor:pointer;">▼</button>
          </form>
          <a href="/thread/${escapeHtml(thread.id)}" class="thread-title" style="flex:1;font-weight:500;color:#222;text-decoration:none;">${escapeHtml(thread.title)}</a>
        </div>
      </td>
      <td class="thread-meta" style="padding:0.75rem 0.5rem;">${escapeHtml(thread.author)}</td>
      <td class="thread-meta" style="padding:0.75rem 0.5rem;">${thread.replies} replies</td>
      <td class="thread-meta" style="padding:0.75rem 0.5rem;">
        ${thread.solved ? '<span style="color:#28a745;font-weight:500;">(Solved)</span> ' : ''}${thread.locked ? '<span style="color:#dc3545;font-weight:500;">(Locked)</span>' : ''}
      </td>
      <td class="thread-meta" style="padding:0.75rem 0.5rem;">${thread.last_post ? formatDate(thread.last_post.created_at) : '-'}</td>
    </tr>`
  );
}

function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}