CREATE TABLE sync_seq (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  seq INTEGER NOT NULL
);

INSERT INTO sync_seq (id, seq) VALUES (1, 0);

CREATE TABLE sync_mutations (
  user_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (user_id, mutation_id)
);

CREATE INDEX sync_mutations_applied_at ON sync_mutations (applied_at);

CREATE TABLE placeholder_games (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  matched_bgg_id INTEGER,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX placeholder_games_user_seq ON placeholder_games (user_id, updated_seq);
