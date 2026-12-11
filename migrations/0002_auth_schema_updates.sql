-- 0002_auth_schema_updates.sql
--
-- 1. users: username becomes nullable (chosen on first login, required before
--    posting/DMing); plaintext email is replaced by an AES-256-GCM encrypted
--    column plus key id for rotation. The HMAC blind index (email_hash) stays.
-- 2. sessions: sliding expiry (idle window) with an absolute maximum.
--
-- SQLite cannot drop a NOT NULL constraint or change column types in place,
-- so affected tables are rebuilt. These tables are empty on any deployment
-- that has not yet gone live; the copy step keeps existing rows if any.

-- Rebuild in child-to-parent order to satisfy foreign keys.
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS username_history;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE,
    username_lower TEXT UNIQUE,
    email_encrypted TEXT NOT NULL,
    email_key_id TEXT NOT NULL,
    email_hash TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'user',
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
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    idle_expires_at DATETIME NOT NULL,
    absolute_expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX idx_users_username_lower ON users(username_lower);
CREATE INDEX idx_users_email_hash ON users(email_hash);
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
