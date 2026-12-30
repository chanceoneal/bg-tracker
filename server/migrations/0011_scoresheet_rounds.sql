-- How many rounds a play of the game starts with. Null on sheets saved before this: one.
ALTER TABLE scoresheets ADD COLUMN rounds INTEGER;
