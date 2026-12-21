import Dexie, { Table } from 'dexie';

import { CollectionEntry } from '../collection/collection.types';
import { Game, PlaceholderGame } from '../games/game.types';

export type SyncedTableName = 'placeholder_games' | 'collection_entries';
/** The fields the server accepts per synced table; local-only fields stay out of the outbox. */
export const DEVICE_FIELDS: Record<SyncedTableName, string[]> = {
  placeholder_games: ['id', 'name', 'matchedBggId'],
  collection_entries: ['id', 'bggId', 'list', 'name', 'kind'],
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
/** `rejections` holds the `Rejection`s the user hasn't seen yet; `lastError` is why the last run failed. `bggUsername` was last used to import. */
export type MetaEntry = { key: 'cursor' | 'lastSyncAt' | 'lastError' | 'rejections' | 'bggUsername'; value: unknown };

/** One IndexedDB database per user, so users on the same device never see each other's data. */
export class AppDb extends Dexie {
  games!: Table<CachedGame, number>;
  recentGames!: Table<RecentGame, number>;
  placeholder_games!: Table<PlaceholderGame, string>;
  collection_entries!: Table<CollectionEntry, string>;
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
    this.version(2)
      .stores({ collection_entries: 'id, bggId, list' })
      // The old version skipped entries while its cursor moved past them, so pull from the start.
      .upgrade(tx => tx.table('meta').delete('cursor'));
  }
}
