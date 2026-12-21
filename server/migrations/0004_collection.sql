CREATE TABLE collection_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  bgg_id INTEGER NOT NULL,
  list TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX collection_entries_user_seq ON collection_entries (user_id, updated_seq);
