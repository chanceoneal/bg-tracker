import Dexie, { Table } from 'dexie';

import { CollectionEntry } from '../collection/collection.types';
import { FriendEntry, FriendLink } from '../friends/friends.types';
import { Game, PlaceholderGame } from '../games/game.types';
import { Guest, Play, PlayMark, PlayPhoto, Rating, SharedPlay } from '../plays/play.types';

export type SyncedTableName = 'placeholder_games' | 'collection_entries' | 'plays' | 'guests' | 'ratings' | 'play_photos' | 'play_marks';
/** Tables the device only reads: they arrive in a pull and are never pushed. */
export type PulledTableName = 'friend_links' | 'shared_plays';
/** The fields the server accepts per synced table; local-only fields stay out of the outbox. */
export const DEVICE_FIELDS: Record<SyncedTableName, string[]> = {
  placeholder_games: ['id', 'name', 'matchedBggId'],
  collection_entries: ['id', 'bggId', 'list', 'name', 'kind'],
  plays: [
    'id', 'status', 'bggId', 'placeholderId', 'gameName', 'playedOn', 'setupStartedAt', 'gameStartedAt',
    'endedAt', 'pauses', 'scoring', 'coopResult', 'players', 'notes',
  ],
  guests: ['id', 'name', 'linkedUserId'],
  ratings: ['id', 'bggId', 'rating', 'ratedAt'],
  play_photos: ['id', 'playId', 'width', 'height', 'bytes', 'takenAt'],
  play_marks: ['id', 'kind', 'playId', 'otherPlayId'],
};
export const PULLED_FIELDS: Record<PulledTableName, string[]> = {
  friend_links: ['id', 'friendId', 'friendName', 'status'],
  shared_plays: [
    'id', 'userId', 'loggedBy', 'status', 'bggId', 'placeholderId', 'gameName', 'playedOn', 'setupStartedAt', 'gameStartedAt',
    'endedAt', 'pauses', 'scoring', 'coopResult', 'players', 'notes', 'photos',
  ],
};
/** Fields only the server sets: kept from a pull, never sent. */
export const SERVER_FIELDS: Partial<Record<SyncedTableName, string[]>> = {
  play_photos: ['uploaded'],
};
/** A photo's shrunk image, kept on the device. */
export type PhotoBlob = { id: string; blob: Blob };
/** A photo whose image the server doesn't have yet. */
export type PhotoUpload = { id: string; addedAt: number; attempts: number };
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
/** `rejections` holds the `Rejection`s the user hasn't seen yet; `lastError` is why the last run failed. `bggUsername` was last used to import. `friendCursors` has how far each friend's lists have been read. */
export type MetaEntry = { key: 'cursor' | 'friendCursors' | 'lastSyncAt' | 'lastError' | 'rejections' | 'bggUsername'; value: unknown };

/** One IndexedDB database per user, so users on the same device never see each other's data. */
export class AppDb extends Dexie {
  games!: Table<CachedGame, number>;
  recentGames!: Table<RecentGame, number>;
  placeholder_games!: Table<PlaceholderGame, string>;
  collection_entries!: Table<CollectionEntry, string>;
  plays!: Table<Play, string>;
  guests!: Table<Guest, string>;
  ratings!: Table<Rating, string>;
  play_photos!: Table<PlayPhoto, string>;
  play_marks!: Table<PlayMark, string>;
  friend_links!: Table<FriendLink, string>;
  shared_plays!: Table<SharedPlay, string>;
  friend_entries!: Table<FriendEntry, string>;
  photoBlobs!: Table<PhotoBlob, string>;
  photoUploads!: Table<PhotoUpload, string>;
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
    this.version(3)
      .stores({
        plays: 'id, status, playedOn, bggId, placeholderId, createdAt',
        guests: 'id, name',
        ratings: 'id, bggId',
        play_photos: 'id, playId',
        photoBlobs: 'id',
        photoUploads: 'id, addedAt',
      })
      .upgrade(tx => tx.table('meta').delete('cursor'));
    this.version(4)
      .stores({
        play_marks: 'id',
        friend_links: 'id, friendId',
        shared_plays: 'id',
        friend_entries: 'id, friendId',
      })
      .upgrade(tx => tx.table('meta').delete('cursor'));
  }
}
