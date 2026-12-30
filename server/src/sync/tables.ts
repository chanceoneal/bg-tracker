import * as v from 'valibot';
import { GAME_KINDS, LIST_NAMES } from '../collection/types.js';
import { guestSchema, playMarkSchema, playPhotoSchema, playSchema, ratingSchema } from '../plays/schemas.js';
import { scoresheetSchema } from '../plays/sheet-schemas.js';

/** A table whose records sync between devices and the server. Later pieces register more. */
export type SyncedTable = {
  /** The D1 table name, also the key devices use in push and pull. */
  name: string;
  /** API field (camelCase) to column (snake_case), for the fields a device may write. */
  fields: Record<string, string>;
  /** Fields stored as JSON text: stringified on push, parsed on pull. The schema checks the parsed value. */
  json?: string[];
  /** Fields newer than the oldest app in use: a push without one keeps what is stored, while null clears it. */
  keepIfMissing?: string[];
  /** API field to column, for fields only the server sets: returned on pull, never written by a push. */
  serverFields?: Record<string, string>;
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

/** One record per game per list. Devices derive the ID from the user, game and list, so adding twice makes one record. */
const collectionEntries: SyncedTable = {
  name: 'collection_entries',
  fields: { bggId: 'bgg_id', list: 'list', name: 'name', kind: 'kind' },
  schema: v.object({
    id: v.pipe(v.string(), v.uuid('id must be a UUID')),
    bggId: v.pipe(v.number(), v.integer('bggId must be a whole number'), v.minValue(1, 'bggId must be positive')),
    list: v.picklist(LIST_NAMES, 'list must be owned, wishlist or want_to_play'),
    name: v.pipe(
      v.string(),
      v.minLength(1, 'Name is required'),
      v.maxLength(300, 'Name must be at most 300 characters'),
    ),
    kind: v.picklist(GAME_KINDS, 'kind must be base or expansion'),
  }),
  canWrite: (userId, existing) => !existing || existing.user_id === userId,
  visibility: { sql: 'user_id = ?', params: (userId) => [userId] },
};

const ownerOnly = {
  canWrite: (userId: string, existing: { user_id: string } | null) => !existing || existing.user_id === userId,
  visibility: { sql: 'user_id = ?', params: (userId: string) => [userId] },
};

/** Players, scores and pauses live inside the play, as JSON. */
const plays: SyncedTable = {
  name: 'plays',
  fields: {
    status: 'status',
    bggId: 'bgg_id',
    placeholderId: 'placeholder_id',
    gameName: 'game_name',
    playedOn: 'played_on',
    setupStartedAt: 'setup_started_at',
    gameStartedAt: 'game_started_at',
    endedAt: 'ended_at',
    pauses: 'pauses',
    scoring: 'scoring',
    coopResult: 'coop_result',
    players: 'players',
    notes: 'notes',
    nightId: 'night_id',
    sheet: 'sheet',
    turns: 'turns',
    round: 'round',
  },
  json: ['pauses', 'players', 'sheet', 'turns', 'round'],
  keepIfMissing: ['sheet', 'turns', 'round'],
  schema: playSchema,
  ...ownerOnly,
};

const guests: SyncedTable = { name: 'guests', fields: { name: 'name', linkedUserId: 'linked_user_id' }, schema: guestSchema, ...ownerOnly };

/** One per user and game: devices derive the ID, so the latest rating replaces the earlier one. */
const ratings: SyncedTable = {
  name: 'ratings',
  fields: { bggId: 'bgg_id', rating: 'rating', ratedAt: 'rated_at' },
  schema: ratingSchema,
  ...ownerOnly,
};

/** One per user and game, with an ID the device derives. */
const scoresheets: SyncedTable = {
  name: 'scoresheets',
  fields: { bggId: 'bgg_id', placeholderId: 'placeholder_id', scoring: 'scoring', rows: 'rows', rounds: 'rounds' },
  json: ['rows'],
  keepIfMissing: ['rounds'],
  schema: scoresheetSchema,
  ...ownerOnly,
};

/** The image itself goes to R2 through /api/photos; `uploaded` says it has arrived. */
const playPhotos: SyncedTable = {
  name: 'play_photos',
  fields: { playId: 'play_id', width: 'width', height: 'height', bytes: 'bytes', takenAt: 'taken_at' },
  serverFields: { uploaded: 'uploaded' },
  schema: playPhotoSchema,
  ...ownerOnly,
};

const playMarks: SyncedTable = {
  name: 'play_marks',
  fields: { kind: 'kind', playId: 'play_id', otherPlayId: 'other_play_id' },
  schema: playMarkSchema,
  ...ownerOnly,
};

/** Read-only for devices: friendships change through /api/friends. */
const friendLinks: SyncedTable = {
  name: 'friend_links',
  fields: {},
  serverFields: { friendId: 'friend_id', friendName: 'friend_name', status: 'status' },
  schema: v.looseObject({}),
  canWrite: () => false,
  visibility: ownerOnly.visibility,
};

export const SYNCED_TABLES: Record<string, SyncedTable> = Object.fromEntries(
  [placeholderGames, collectionEntries, plays, guests, ratings, playPhotos, playMarks, scoresheets, friendLinks].map((table) => [table.name, table]),
);
