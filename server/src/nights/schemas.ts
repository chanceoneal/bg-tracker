import * as v from 'valibot';
import { GAME_KINDS } from '../collection/types.js';

const uuid = (field: string) => v.pipe(v.string(), v.uuid(`${field} must be a UUID`));
/** Stored in one format, so timestamps compare as text. */
const timestamp = (field: string) =>
  v.pipe(
    v.string(),
    v.isoTimestamp(`${field} must be a timestamp`),
    v.transform((s) => new Date(s).toISOString()),
  );

export const nightSchema = v.object({
  id: uuid('id'),
  hostUserId: v.nullable(uuid('hostUserId')),
  startedAt: timestamp('startedAt'),
  endedAt: v.nullable(timestamp('endedAt')),
});

export const nightPersonSchema = v.object({
  id: uuid('id'),
  nightId: uuid('nightId'),
  /** Their account; null for a guest. */
  userId: v.nullable(uuid('userId')),
  name: v.pipe(v.string(), v.trim(), v.minLength(1, 'Name is required'), v.maxLength(50, 'Name must be at most 50 characters')),
  sharesLists: v.nullable(v.boolean('sharesLists must be true or false')),
});

export const nightGameSchema = v.object({
  id: uuid('id'),
  nightId: uuid('nightId'),
  bggId: v.pipe(v.number(), v.integer('bggId must be a whole number'), v.minValue(1, 'bggId must be positive')),
  name: v.pipe(v.string(), v.minLength(1, 'Name is required'), v.maxLength(300, 'Name must be at most 300 characters')),
  kind: v.picklist(GAME_KINDS, 'kind must be base or expansion'),
  ownerId: v.nullable(uuid('ownerId')),
});

export type NightRecord = v.InferOutput<typeof nightSchema>;
export type NightPersonRecord = v.InferOutput<typeof nightPersonSchema>;
export type NightGameRecord = v.InferOutput<typeof nightGameSchema>;
