-- Who may have scores read from their photos. The owner switches it on by hand: see server/CLAUDE.md.
ALTER TABLE users ADD COLUMN can_read_photos INTEGER NOT NULL DEFAULT 0;
