// Thread row component for the thread list table
type ThreadRow = {
  id: string;
  title: string;
  created_at: string;
  locked: number;
  solved: number;
  author: string;
  replies: number;
  last_post?: {
    id: string;
    username: string;
    created_at: string;
  } | null;
};

export function renderThreadRow(thread: ThreadRow): string {
  const formatDate = (date: string) => new Date(date).toLocaleDateString();
  
  return (
    `<tr>
      <td>
        <a href="/thread/${escapeHtml(thread.id)}" class="thread-title">${escapeHtml(thread.title)}</a>
      </td>
      <td class="thread-meta">${escapeHtml(thread.author)}</td>
      <td class="thread-meta">${thread.replies} replies</td>
      <td class="thread-meta">
        ${thread.solved ? '(Solved) ' : ''}${thread.locked ? '(Locked)' : ''}
      </td>
      <td class="thread-meta">
        ${thread.last_post ? formatDate(thread.last_post.created_at) : '-'}
      </td>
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