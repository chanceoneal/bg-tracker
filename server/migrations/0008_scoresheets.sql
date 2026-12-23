-- One per user and game: the rows a game is scored with. A play keeps its own copy.
CREATE TABLE scoresheets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  bgg_id INTEGER,
  placeholder_id TEXT,
  scoring TEXT NOT NULL,
  rows TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX scoresheets_user_seq ON scoresheets (user_id, updated_seq);
CREATE INDEX scoresheets_game ON scoresheets (bgg_id);

ALTER TABLE plays ADD COLUMN sheet TEXT;
