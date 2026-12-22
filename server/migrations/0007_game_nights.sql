CREATE TABLE game_nights (
  id TEXT PRIMARY KEY,
  -- Who started it.
  user_id TEXT NOT NULL,
  host_user_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  last_activity_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Who is at a night. `person_id` is their account, null for a guest; `user_id` is who added them.
-- `shares_lists` is the person's own answer to showing their lists to people there who aren't friends.
CREATE TABLE night_people (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  night_id TEXT NOT NULL,
  person_id TEXT,
  name TEXT NOT NULL,
  shares_lists INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX night_people_night ON night_people (night_id);
CREATE INDEX night_people_person ON night_people (person_id, deleted);

-- Games people brought.
CREATE TABLE night_games (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  night_id TEXT NOT NULL,
  bgg_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  owner_id TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX night_games_night ON night_games (night_id);

ALTER TABLE plays ADD COLUMN night_id TEXT;
CREATE INDEX plays_night ON plays (night_id) WHERE night_id IS NOT NULL;
