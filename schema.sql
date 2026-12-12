-- OmniGhost Forum — SQLite Schema

-- Auth & Users
CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE, -- nullable until first-time choice; required before posting/DMing
    username_lower TEXT UNIQUE, -- case-insensitive uniqueness
    email_encrypted TEXT NOT NULL, -- AES-256-GCM ciphertext
    email_key_id TEXT NOT NULL, -- encryption key used, for rotation
    email_hash TEXT NOT NULL UNIQUE, -- HMAC blind index for lookup
    role TEXT NOT NULL DEFAULT 'user', -- user, moderator, admin
    karma INTEGER DEFAULT 0, -- User's total karma (sum of post karma)
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE username_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    changed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY, -- SHA-256 of 160-bit token
    user_id TEXT NOT NULL,
    idle_expires_at DATETIME NOT NULL, -- sliding window
    absolute_expires_at DATETIME NOT NULL, -- absolute maximum
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE otp_attempts (
    email_hash TEXT PRIMARY KEY,
    otp_hash TEXT NOT NULL,
    attempts INTEGER DEFAULT 0,
    expires_at DATETIME NOT NULL
);

-- OAuth linked accounts (provider identity -> forum user).
-- Linked to an existing account only when the provider email is verified.
CREATE TABLE oauth_accounts (
    provider TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (provider, provider_account_id),
    FOREIGN KEY(user_id) REFERENCES users(id)
);

-- Magic-link tokens: ACCOUNT RECOVERY ONLY, never normal login.
-- Stored as SHA-256 hash; single-use; 15-minute TTL (enforced in code).
CREATE TABLE recovery_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

-- Forum
CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT
);

CREATE TABLE threads (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    title TEXT NOT NULL,
    locked INTEGER DEFAULT 0,
    solved INTEGER DEFAULT 0,
    karma INTEGER DEFAULT 0, -- Net upvotes (Reddit-style)
    view_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(category_id) REFERENCES categories(id),
    FOREIGN KEY(author_id) REFERENCES users(id)
);

CREATE TABLE post_flairs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    color TEXT, -- For UI display
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE thread_flairs (
    thread_id TEXT PRIMARY KEY,
    flair_id TEXT NOT NULL,
    FOREIGN KEY(thread_id) REFERENCES threads(id) ON DELETE CASCADE,
    FOREIGN KEY(flair_id) REFERENCES post_flairs(id) ON DELETE CASCADE
);

CREATE TABLE posts (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    body TEXT NOT NULL, -- Encrypted
    key_id TEXT NOT NULL, -- For encryption rotation
    parent_post_id TEXT, -- For nested replies
    karma INTEGER DEFAULT 0, -- Net upvotes
    view_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(thread_id) REFERENCES threads(id),
    FOREIGN KEY(author_id) REFERENCES users(id),
    FOREIGN KEY(parent_post_id) REFERENCES posts(id)
);

CREATE TABLE votes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    thread_id TEXT, -- NULL for post votes
    post_id TEXT,   -- NULL for thread votes
    vote_type INTEGER NOT NULL, -- 1 for upvote, -1 for downvote
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, thread_id),  -- One vote per user per thread
    UNIQUE(user_id, post_id),   -- One vote per user per post
    FOREIGN KEY(thread_id) REFERENCES threads(id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- DMs
CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE conversation_participants (
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    last_read_at DATETIME,
    unread_count INTEGER DEFAULT 0, -- For real-time notifications
    PRIMARY KEY(conversation_id, user_id),
    FOREIGN KEY(conversation_id) REFERENCES conversations(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    body TEXT NOT NULL, -- Encrypted
    key_id TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(conversation_id) REFERENCES conversations(id),
    FOREIGN KEY(sender_id) REFERENCES users(id)
);

-- Audits
CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    event TEXT NOT NULL,
    ip TEXT,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Indices
CREATE INDEX idx_users_username_lower ON users(username_lower);
CREATE INDEX idx_users_email_hash ON users(email_hash);
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_oauth_accounts_user_id ON oauth_accounts(user_id);
CREATE INDEX idx_recovery_tokens_user_id ON recovery_tokens(user_id);
CREATE INDEX idx_recovery_tokens_expires_at ON recovery_tokens(expires_at);
CREATE INDEX idx_threads_category_id ON threads(category_id);
CREATE INDEX idx_posts_thread_id ON posts(thread_id);
CREATE INDEX idx_posts_parent_thread_id ON posts(parent_post_id, thread_id);
CREATE INDEX idx_votes_thread_id ON votes(thread_id);
CREATE INDEX idx_votes_post_id ON votes(post_id);
CREATE INDEX idx_messages_conversation_id ON messages(conversation_id);
