-- Turn timers and the round being played, as JSON. Null on plays without them.
ALTER TABLE plays ADD COLUMN turns TEXT;
ALTER TABLE plays ADD COLUMN round TEXT;
