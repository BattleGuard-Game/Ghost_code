// Post component for thread view
type PostRow = {
  id: string;
  body: string;
  key_id: string;
  created_at: string;
  author: string;
};

export function renderPostRow(post: PostRow): string {
  const formatDate = (date: string) => new Date(date).toLocaleDateString();
  
  return (
    `<div>
      <div class="post" style="background:#fff;border:1px solid #ddd;border-radius:2px;margin-bottom:1rem;overflow:hidden;">
        <div class="post-header" style="background:#fafafa;border-bottom:1px solid #eee;padding:0.75rem 1rem;">
          <span class="post-author" style="font-weight:500;color:#222;">${escapeHtml(post.author)}</span>
          <span class="post-time" style="color:#666;font-size:0.8rem;margin-left:0.5rem;">${formatDate(post.created_at)}</span>
        </div>
        <div class="post-body" style="padding:1rem;">
          ${escapeHtml(post.body).split('\n').map(line => `<p>${escapeHtml(line)}</p>`).join('')}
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