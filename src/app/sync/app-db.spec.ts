import Dexie from 'dexie';

import { AppDb } from './app-db';

describe('AppDb', () => {
  afterEach(() => Dexie.delete('bg-tracker-old'));

  it('upgrading keeps data and pulls everything again', async () => {
    const old = new Dexie('bg-tracker-old');
    old.version(1).stores({
      games: 'bggId, name',
      recentGames: 'bggId, viewedAt',
      placeholder_games: 'id, updatedAt',
      outbox: '++localSeq, [table+recordId]',
      meta: 'key',
    });
    await old.table('placeholder_games').add({ id: 'p1', name: 'Mine', matchedBggId: null, updatedAt: 'x' });
    await old.table('outbox').add({ mutationId: 'm', table: 'placeholder_games', op: 'delete', recordId: 'p2' });
    await old.table('meta').bulkAdd([{ key: 'cursor', value: 40 }, { key: 'lastSyncAt', value: 'then' }]);
    old.close();

    const db = new AppDb('old');
    expect(await db.meta.get('cursor')).toBeUndefined();
    expect((await db.meta.get('lastSyncAt'))?.value).toBe('then');
    expect((await db.placeholder_games.get('p1'))?.name).toBe('Mine');
    expect(await db.outbox.count()).toBe(1);
    expect(await db.collection_entries.count()).toBe(0);
    db.close();
  });

  it('upgrading from version 2 keeps lists and pulls everything again', async () => {
    const old = new Dexie('bg-tracker-old');
    old.version(2).stores({
      games: 'bggId, name',
      recentGames: 'bggId, viewedAt',
      placeholder_games: 'id, updatedAt',
      collection_entries: 'id, bggId, list',
      outbox: '++localSeq, [table+recordId]',
      meta: 'key',
    });
    await old.table('collection_entries').add({ id: 'e1', bggId: 1, list: 'owned', name: 'X', kind: 'base', updatedAt: 'x' });
    await old.table('placeholder_games').add({ id: 'p1', name: 'Mine', matchedBggId: null, updatedAt: 'x' });
    await old.table('meta').put({ key: 'cursor', value: 40 });
    old.close();

    const db = new AppDb('old');
    expect(await db.meta.get('cursor')).toBeUndefined();
    expect(await db.collection_entries.count()).toBe(1);
    expect(await db.placeholder_games.count()).toBe(1);
    expect(await db.plays.count()).toBe(0);
    expect(await db.photoUploads.count()).toBe(0);
    db.close();
  });

  it('upgrading from version 3 keeps plays and pulls everything again', async () => {
    const old = new Dexie('bg-tracker-old');
    old.version(3).stores({ plays: 'id, status, playedOn, bggId, placeholderId, createdAt', meta: 'key' });
    await old.table('plays').add({ id: 'x', status: 'finished', playedOn: '2026-12-21', players: [] });
    await old.table('meta').put({ key: 'cursor', value: 40 });
    old.close();

    const db = new AppDb('old');
    expect(await db.meta.get('cursor')).toBeUndefined();
    expect(await db.plays.count()).toBe(1);
    expect(await db.shared_plays.count()).toBe(0);
    expect(await db.friend_entries.count()).toBe(0);
    db.close();
  });

  it('upgrading from version 4 reads friends from the start, for the ratings they gave before', async () => {
    const old = new Dexie('bg-tracker-old');
    old.version(4).stores({ friend_entries: 'id, friendId', meta: 'key' });
    await old.table('friend_entries').add({ id: 'e1', friendId: 'B' });
    await old.table('meta').bulkAdd([{ key: 'cursor', value: 40 }, { key: 'friendCursors', value: { B: 9 } }]);
    old.close();

    const db = new AppDb('old');
    expect(await db.meta.count()).toBe(0);
    expect(await db.friend_entries.count()).toBe(1);
    expect([await db.friend_ratings.count(), await db.game_nights.count()]).toEqual([0, 0]);
    db.close();
  });

  it('upgrading from version 5 pulls everything again, for scoresheets', async () => {
    const old = new Dexie('bg-tracker-old');
    old.version(5).stores({ plays: 'id, status, playedOn, bggId, placeholderId, createdAt', meta: 'key' });
    await old.table('plays').add({ id: 'x', status: 'finished', playedOn: '2026-12-21', players: [] });
    await old.table('meta').bulkAdd([{ key: 'cursor', value: 40 }, { key: 'friendCursors', value: { B: 9 } }]);
    old.close();

    const db = new AppDb('old');
    expect((await db.meta.toArray()).map(m => m.key)).toEqual(['friendCursors']);
    expect([await db.plays.count(), await db.scoresheets.count()]).toEqual([1, 0]);
    db.close();
  });

  it('upgrading from version 6 pulls everything again, for the rounds of scoresheets', async () => {
    const old = new Dexie('bg-tracker-old');
    old.version(6).stores({ scoresheets: 'id, bggId, placeholderId', meta: 'key' });
    await old.table('scoresheets').add({ id: 'x', bggId: 1, placeholderId: null, scoring: 'highest', rows: [] });
    await old.table('meta').put({ key: 'cursor', value: 40 });
    old.close();

    const db = new AppDb('old');
    expect([await db.meta.count(), await db.scoresheets.count()]).toEqual([0, 1]);
    db.close();
  });
});
