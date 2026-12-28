import * as v from 'valibot';
import { MAX_ROUNDS, MAX_ROWS, sheetRowSchema } from '../plays/sheet-schemas.js';

export const PHOTO_KINDS = ['sheet', 'track', 'screen', 'board'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

/** What a device asks for. The play itself needn't have synced, so its players and rows come along. */
export const readingRequestSchema = v.pipe(
  v.object({
    kind: v.picklist(PHOTO_KINDS, 'kind must be sheet, track, screen or board'),
    players: v.pipe(
      v.array(
        v.object({
          id: v.pipe(v.string(), v.uuid('Player id must be a UUID')),
          name: v.pipe(v.string(), v.trim(), v.minLength(1, 'Player name is required'), v.maxLength(50, 'Player name must be at most 50 characters')),
          color: v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1, 'Color is required'), v.maxLength(30, 'Color must be at most 30 characters'))),
        }),
      ),
      v.minLength(1, 'A reading needs at least one player'),
      v.maxLength(20, 'A reading can have at most 20 players'),
      v.check((players) => new Set(players.map((p) => p.id)).size === players.length, 'Player ids must be unique'),
    ),
    /** The rows in use, or none for a play without a scoresheet. */
    rows: v.pipe(
      v.array(sheetRowSchema),
      v.maxLength(MAX_ROWS, `A scoresheet can have at most ${MAX_ROWS} rows`),
      v.check((rows) => new Set(rows.map((r) => r.id)).size === rows.length, 'Row ids must be unique'),
    ),
    /** The most rounds to read. */
    rounds: v.pipe(v.number(), v.integer('rounds must be a whole number'), v.minValue(1, 'rounds must be positive'), v.maxValue(MAX_ROUNDS, `At most ${MAX_ROUNDS} rounds`)),
  }),
  v.check((r) => r.kind !== 'board' || r.rows.some((row) => row.kind === 'count'), 'Counting the board needs a row that counts items'),
);
export type ReadingRequest = v.InferOutput<typeof readingRequestSchema>;

export const READING_PROBLEMS = ['blurry', 'dark', 'no_scores', 'covered'] as const;

export type ReadValue = {
  rowId: string;
  /** From 0, as in a play's sheet. Always 0 for a row that isn't per round. */
  round: number;
  /** A number, or the id of an option for a choice row. */
  value: number | string;
  sure: boolean;
};
export type ReadPlayer = {
  /** Null when what is written matches nobody in the play. */
  playerId: string | null;
  /** The name or color seen in the photo. */
  label: string;
  total: number | null;
  values: ReadValue[];
  /** Whether both the player and the total are clear. */
  sure: boolean;
};
export type Reading = { players: ReadPlayer[]; problem: (typeof READING_PROBLEMS)[number] | null };
