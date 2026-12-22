-- Two rows per friendship or request, one for each person, so each device pulls its own.
CREATE TABLE friend_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  friend_id TEXT NOT NULL,
  friend_name TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, friend_id)
);
CREATE INDEX friend_links_user_seq ON friend_links (user_id, updated_seq);

-- One invite link per user; a new one replaces it.
CREATE TABLE invites (
  user_id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL
);

-- Who a play is shared with. `removed`: 0 can see it, 1 no longer, 2 only while a batch works it out again.
CREATE TABLE play_viewers (
  play_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (play_id, user_id)
);
CREATE INDEX play_viewers_user_seq ON play_viewers (user_id, updated_seq);

CREATE TABLE play_marks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  play_id TEXT NOT NULL,
  other_play_id TEXT,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX play_marks_user_seq ON play_marks (user_id, updated_seq);
