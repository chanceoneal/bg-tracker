-- Raised by a password reset. A login token carries the number it was made with, so older ones stop working.
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;

-- Links that can still set a new password. Only a hash of the link's token is kept.
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  expires_at TEXT NOT NULL
);
CREATE INDEX password_resets_user ON password_resets (user_id);
