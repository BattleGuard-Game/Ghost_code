// Post component for thread view (Reddit-style with voting)
type PostRow = {
  id: string;
  body: string;
  key_id: string;
  created_at: string;
  author: string;
  karma?: number; // Reddit-style upvote karma (optional for now)
  user_vote?: number | null; // Current user's vote: 1, -1, or null
};

export function renderPostRow(post: PostRow): string {
  const karma = post.karma ?? 0;
  const formatDate = (date: string) => new Date(date).toLocaleDateString();
  
  // Karma styling - positive in green, negative in red
  const karmaClass = karma > 0 ? 'karma-positive' : (karma < 0 ? 'karma-negative' : 'karma-neutral');
  
  // Simple markdown-like formatting
  const formatBody = (text: string): string => {
    return escapeHtml(text)
      .split('\n')
      .map(line => {
        // Code blocks
        if (line.startsWith('```')) return '<pre><code>';
        // Headers
        if (line.startsWith('# ')) return '<h3>';
        if (line.startsWith('## ')) return '<h4>';
        // Bold
        if (line.includes('**')) return line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        return `<p>${line}</p>`;
      })
      .join('\n');
  };
  
  return (
    `<div class="post" style="border:1px solid #ddd;border-radius:2px;margin-bottom:1rem;overflow:hidden;background:#fff;display:flex;">
      <!-- Vote column -->
      <div style="display:flex;flex-direction:column;align-items:center;padding:0.75rem;background:#fafafa;border-right:1px solid #eee;">
        <form action="/vote/post/${escapeHtml(post.id)}" method="POST" style="display:flex;flex-direction:column;gap:0.25rem;">
          <input type="hidden" name="_csrf_token" value="placeholder" />
          <button type="submit" name="vote" value="1" style="background:#eee;border:1px solid #ccc;border-radius:0 0 2px 0;width:24px;height:24px;font-size:14px;line-height:1;font-weight:bold;color:${post.user_vote === 1 ? '#0066cc' : '#666'};cursor:pointer;">▲</button>
          <span style="font-size:1.25rem;font-weight:500;color:${karmaClass};line-height:1;">${karma}</span>
          <button type="submit" name="vote" value="-1" style="background:#eee;border:1px solid #ccc;border-radius:0 2px 0 0;width:24px;height:24px;font-size:14px;line-height:1;font-weight:bold;color:${post.user_vote === -1 ? '#cc0000' : '#666'};cursor:pointer;">▼</button>
        </form>
      </div>
      <!-- Content column -->
      <div style="flex:1;padding:0.75rem 1rem;">
        <div style="border-bottom:1px solid #eee;padding:0 0 0.5rem;margin-bottom:0.5rem;">
          <span class="post-author" style="font-weight:500;color:#222;">${escapeHtml(post.author)}</span>
          <span class="post-time" style="color:#666;font-size:0.8rem;margin-left:0.5rem;">${formatDate(post.created_at)}</span>
          ${karma !== 0 ? `<span class="karma-badge" style="margin-left:0.5rem;color:${karmaClass};font-size:0.85rem;">(${karma > 0 ? '+' : ''}${Math.abs(karma)})</span>` : ''}
        </div>
        <div class="post-body" style="line-height:1.6;color:#333;">
          ${formatBody(post.body)}
        </div>
      </div>
    </div>`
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