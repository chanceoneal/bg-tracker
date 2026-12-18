import * as v from 'valibot';

/** A table whose records sync between devices and the server. Later pieces register more. */
export type SyncedTable = {
  /** The D1 table name, also the key devices use in push and pull. */
  name: string;
  /** API field (camelCase) to column (snake_case), for the fields a device may write. */
  fields: Record<string, string>;
  /** What a device may write. Keys outside the schema are dropped. */
  schema: v.GenericSchema;
  /** Whether `userId` may write over `existing` (null when the record is new). */
  canWrite(userId: string, existing: { user_id: string } | null): boolean;
  /** SQL condition (and its parameters) selecting the records a user may see. */
  visibility: { sql: string; params(userId: string): unknown[] };
};

const placeholderGames: SyncedTable = {
  name: 'placeholder_games',
  fields: { name: 'name', matchedBggId: 'matched_bgg_id' },
  schema: v.object({
    id: v.pipe(v.string(), v.uuid('id must be a UUID')),
    name: v.pipe(
      v.string(),
      v.trim(),
      v.minLength(1, 'Name is required'),
      v.maxLength(100, 'Name must be at most 100 characters'),
    ),
    matchedBggId: v.nullable(v.pipe(v.number(), v.integer('matchedBggId must be a whole number'), v.minValue(1, 'matchedBggId must be positive'))),
  }),
  canWrite: (userId, existing) => !existing || existing.user_id === userId,
  visibility: { sql: 'user_id = ?', params: (userId) => [userId] },
};

export const SYNCED_TABLES: Record<string, SyncedTable> = Object.fromEntries(
  [placeholderGames].map((table) => [table.name, table]),
);
