// Main layout component with classic forum header
import { APP_NAME } from '../../config.js';

type Props = {
  children: string;
  user?: { username: string | null } | null;
};

export function renderLayout({ children, user }: Props): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer-policy" content="no-referrer" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${APP_NAME}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { 
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #f5f5f5;
      color: #222;
      line-height: 1.6;
    }
    a { color: #0066cc; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container { max-width: 1200px; margin: 0 auto; padding: 0 1rem; }
    
    .header {
      background: #fff;
      border-bottom: 1px solid #ddd;
      padding: 0.75rem 0;
      position: sticky;
      top: 0;
      z-index: 100;
    }
    .header-inner { display: flex; align-items: center; justify-content: space-between; }
    .logo { font-size: 1.25rem; font-weight: 600; }
    .logo a { color: inherit; }
    
    .nav { display: flex; gap: 1.5rem; align-items: center; }
    .nav a { 
      color: #555;
      font-size: 0.9rem;
      font-weight: 500;
    }
    .nav a:hover { color: #000; }
    
    .main { padding: 1rem 0; }
  </style>
</head>
<body>
  <header class="header">
    <div class="container header-inner">
      <div class="logo">
        <a href="/">${APP_NAME}</a>
      </div>
      <nav class="nav">
        <a href="/categories">Categories</a>
        ${user && user.username ? `<a href="/u/${escapeHtml(user.username)}">${escapeHtml(user.username)}</a>
        <a href="/dm/conversations">Messages</a>` : `<a href="/login">Login</a>`}
        ${user ? `<form action="/auth/logout" method="POST">
          <button type="submit" style="background:#666;color:#fff;border:none;padding:0.25rem 0.75rem;border-radius:2px;cursor:pointer;font-size:0.9rem;">Logout</button>
        </form>` : `<a href="/login">Login</a>`}
      </nav>
    </div>
  </header>
  <main class="main container">
    ${children}
  </main>
</body>
</html>`;
}

function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}