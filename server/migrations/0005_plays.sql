CREATE TABLE plays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL,
  bgg_id INTEGER,
  placeholder_id TEXT,
  game_name TEXT NOT NULL,
  played_on TEXT NOT NULL,
  setup_started_at TEXT,
  game_started_at TEXT,
  ended_at TEXT,
  pauses TEXT NOT NULL,
  scoring TEXT NOT NULL,
  coop_result TEXT,
  players TEXT NOT NULL,
  notes TEXT,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX plays_user_seq ON plays (user_id, updated_seq);

CREATE TABLE guests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  linked_user_id TEXT,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX guests_user_seq ON guests (user_id, updated_seq);

CREATE TABLE ratings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  bgg_id INTEGER NOT NULL,
  rating INTEGER NOT NULL,
  rated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ratings_user_seq ON ratings (user_id, updated_seq);

CREATE TABLE play_photos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  play_id TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  taken_at TEXT NOT NULL,
  uploaded INTEGER NOT NULL DEFAULT 0,
  updated_seq INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX play_photos_user_seq ON play_photos (user_id, updated_seq);
CREATE INDEX play_photos_play ON play_photos (play_id);
CREATE INDEX play_photos_cleanup ON play_photos (deleted, uploaded, updated_at);
