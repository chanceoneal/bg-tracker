CREATE TABLE games (
  bgg_id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  year INTEGER,
  min_players INTEGER,
  max_players INTEGER,
  best_players TEXT NOT NULL DEFAULT '',
  min_time INTEGER,
  max_time INTEGER,
  playing_time INTEGER,
  weight REAL,
  bgg_rating REAL,
  bgg_ratings_count INTEGER,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  thumbnail_url TEXT,
  fetched_at TEXT NOT NULL
);

CREATE INDEX games_fetched_at ON games (fetched_at);

CREATE TABLE game_links (
  base_bgg_id INTEGER NOT NULL,
  expansion_bgg_id INTEGER NOT NULL,
  base_name TEXT NOT NULL,
  expansion_name TEXT NOT NULL,
  PRIMARY KEY (base_bgg_id, expansion_bgg_id)
);

CREATE INDEX game_links_expansion ON game_links (expansion_bgg_id);
