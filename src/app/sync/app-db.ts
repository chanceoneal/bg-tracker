import Dexie, { Table } from 'dexie';

import { Game, PlaceholderGame } from '../games/game.types';

export type SyncedTableName = 'placeholder_games';
/** The fields the server accepts per synced table; local-only fields stay out of the outbox. */
export const DEVICE_FIELDS: Record<SyncedTableName, string[]> = {
  placeholder_games: ['id', 'name', 'matchedBggId'],
};
export type CachedGame = Game & { cachedAt: number };
export type RecentGame = { bggId: number; viewedAt: number };
export type OutboxEntry = {
  localSeq?: number;
  mutationId: string;
  table: SyncedTableName;
  op: 'upsert' | 'delete';
  recordId: string;
  record: { id: string } & Record<string, unknown>;
  attempts: number;
};
/** A change the server refused, worded for the user. */
export type Rejection = { mutationId: string; message: string };
/** `rejections` holds the `Rejection`s the user hasn't seen yet; `lastError` is why the last run failed. */
export type MetaEntry = { key: 'cursor' | 'lastSyncAt' | 'lastError' | 'rejections'; value: unknown };

/** One IndexedDB database per user, so users on the same device never see each other's data. */
export class AppDb extends Dexie {
  games!: Table<CachedGame, number>;
  recentGames!: Table<RecentGame, number>;
  placeholder_games!: Table<PlaceholderGame, string>;
  outbox!: Table<OutboxEntry, number>;
  meta!: Table<MetaEntry, string>;

  constructor(userId: string) {
    super(`bg-tracker-${userId}`);
    this.version(1).stores({
      games: 'bggId, name',
      recentGames: 'bggId, viewedAt',
      placeholder_games: 'id, updatedAt',
      outbox: '++localSeq, [table+recordId]',
      meta: 'key',
    });
  }
}
