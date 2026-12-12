-- 0003_oauth_recovery.sql
--
-- Phase 3 (AGENTS.md §12): OAuth (Google, GitHub) and account recovery.
--
-- 1. oauth_accounts: links a forum user to a provider account
--    (provider + provider_account_id are the provider's identity).
--    A provider is linked to an existing account only when the provider
--    reports the email as verified (checked in application code).
-- 2. recovery_tokens: magic-link tokens for ACCOUNT RECOVERY ONLY
--    (never normal login). Only the SHA-256 hash of the token is stored;
--    single-use (row deleted on consumption); 15-minute TTL enforced in code.

CREATE TABLE oauth_accounts (
    provider TEXT NOT NULL,            -- 'google' | 'github'
    provider_account_id TEXT NOT NULL, -- provider's stable user id
    user_id TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (provider, provider_account_id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE recovery_tokens (
    token_hash TEXT PRIMARY KEY, -- SHA-256 of the single-use token
    user_id TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX idx_oauth_accounts_user_id ON oauth_accounts(user_id);
CREATE INDEX idx_recovery_tokens_user_id ON recovery_tokens(user_id);
CREATE INDEX idx_recovery_tokens_expires_at ON recovery_tokens(expires_at);
