import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import Dexie from 'dexie';

import { loginAs, makeGame } from '../collection/testing';
import { Placeholders } from '../games/placeholders';
import { DbService } from '../sync/db.service';
import { SYNC_SCHEDULER, SyncStore } from '../sync/sync-store';
import { GuestsService } from './guests.service';
import { PlaceholderPlays } from './placeholder-plays';
import { Play } from './play.types';
import { finish, startGame } from './play-times';
import { PlaysService } from './plays.service';
import { ratingId } from './rating-id';

@Component({ template: '' })
class Blank {}

describe('PlaysService', () => {
  let plays: PlaysService;
  let guests: GuestsService;
  let dbs: DbService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: '**', component: Blank }]), { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } }],
    });
    loginAs('A');
    dbs = TestBed.inject(DbService);
    plays = TestBed.inject(PlaysService);
    guests = TestBed.inject(GuestsService);
  });

  afterEach(async () => {
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  const stored = (id: string) => dbs.current().plays.get(id) as Promise<Play>;
  const outboxTables = async () => (await dbs.current().outbox.toArray()).map(e => `${e.op}:${e.table}`);

  it('starts a play with just the user, dated today, scored highest', async () => {
    const id = await plays.start({ bggId: 295947 }, 'Cascadia');
    const play = await stored(id);
    expect(play).toMatchObject({ status: 'in_progress', bggId: 295947, placeholderId: null, gameName: 'Cascadia', scoring: 'highest', pauses: [] });
    expect(play.players).toEqual([expect.objectContaining({ isMe: true, name: 'A', guestId: null, score: null, won: false })]);
    expect(play.playedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await outboxTables()).toEqual(['upsert:plays']);
  });

  it("copies the last play's players with new ids and no scores, and this game's last scoring", async () => {
    const sam = await guests.add('Sam');
    const first = await plays.start({ bggId: 1 }, 'Root');
    await plays.update(first, p => ({
      ...p,
      scoring: 'lowest',
      players: [...p.players, { id: crypto.randomUUID(), guestId: sam.id, isMe: false, name: 'Sam', score: 4, team: null, won: true }],
    }));
    await plays.finish(first, p => p, null);
    await new Promise(r => setTimeout(r, 2));
    const other = await plays.start({ bggId: 2 }, 'Azul');
    await new Promise(r => setTimeout(r, 2));
    const again = await plays.start({ bggId: 1 }, 'Root');

    const previous = await stored(first);
    const next = await stored(again);
    expect(next.players.map(p => p.name)).toEqual(['A', 'Sam']);
    expect(next.players.every(p => p.score === null && !p.won)).toBe(true);
    expect(next.players.map(p => p.id)).not.toContain(previous.players[1].id);
    expect(next.scoring).toBe('lowest');
    expect((await stored(other)).scoring).toBe('highest');
  });

  it('applies changes to the stored play, so quick taps both count', async () => {
    const id = await plays.start({ bggId: 1 }, 'Root');
    await Promise.all([
      plays.update(id, p => ({ ...p, notes: 'one' })),
      plays.update(id, p => ({ ...p, scoring: 'coop' })),
    ]);
    expect(await stored(id)).toMatchObject({ notes: 'one', scoring: 'coop' });
  });

  it('saves the play and its rating together, writing the rating only when it changes', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    await plays.finish(id, p => p, { bggId: 7, value: 8 });
    const rId = await ratingId('A', 7);
    expect(await dbs.current().ratings.get(rId)).toMatchObject({ bggId: 7, rating: 8 });
    expect((await stored(id)).status).toBe('finished');

    await dbs.current().outbox.clear();
    await plays.finish(id, p => p, { bggId: 7, value: 8 });
    expect(await outboxTables()).toEqual(['upsert:plays']);

    await plays.finish(id, p => p, { bggId: 7, value: null });
    expect(await dbs.current().ratings.get(rId)).toBeUndefined();
  });

  it('saves nothing when the play write fails', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    await dbs.current().outbox.clear();
    await expect(
      plays.finish(id, () => { throw new Error('boom'); }, { bggId: 7, value: 9 }),
    ).rejects.toThrow('boom');
    expect(await dbs.current().ratings.count()).toBe(0);
    expect(await dbs.current().outbox.count()).toBe(0);
  });

  it('saves the quickest log with no times or scores', async () => {
    const id = await plays.start({ bggId: 1 }, 'Root');
    await plays.update(id, p => startGame(p, new Date()));
    await plays.saveQuick(id);
    expect(await stored(id)).toMatchObject({ status: 'finished', scoring: 'none', setupStartedAt: null, gameStartedAt: null, endedAt: null });
  });

  it('deletes a play with its photos, keeping guests and ratings', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    await plays.finish(id, p => p, { bggId: 7, value: 6 });
    const db = dbs.current();
    const store = TestBed.inject(SyncStore);
    await store.upsert('play_photos', { id: 'f1', playId: id, width: 1, height: 1, bytes: 1, takenAt: 't' });
    await db.photoBlobs.put({ id: 'f1', blob: new Blob(['x']) });
    await db.photoUploads.put({ id: 'f1', addedAt: 1, attempts: 0 });
    await guests.add('Sam');

    await plays.delete(id);

    expect(await db.plays.get(id)).toBeUndefined();
    expect(await db.play_photos.count()).toBe(0);
    expect(await db.photoBlobs.count()).toBe(0);
    expect(await db.photoUploads.count()).toBe(0);
    expect(await db.guests.count()).toBe(1);
    expect(await db.ratings.count()).toBe(1);
  });

  it('shows a play from another device in progress, and finishing it here wins', async () => {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const fromPhone: Play = {
      id, status: 'in_progress', bggId: 1, placeholderId: null, gameName: 'Root', playedOn: '2026-12-21',
      setupStartedAt: null, gameStartedAt: now, endedAt: null, pauses: [], scoring: 'highest', coopResult: null,
      players: [{ id: 'x', guestId: null, isMe: true, name: 'A', score: null, team: null, won: false }],
      notes: null, createdAt: now, updatedAt: now,
    };
    await dbs.current().plays.put(fromPhone);
    await TestBed.inject(SyncStore).pendingCount();
    await vi.waitFor(() => expect(plays.inProgress().map(p => p.id)).toEqual([id]));
    await plays.finish(id, p => finish(p, new Date()), null);
    await vi.waitFor(() => expect(plays.inProgress()).toEqual([]));
    expect((await stored(id)).endedAt).not.toBeNull();
  });

  it('lists recent plays and the games of recent plays once each', async () => {
    for (const [bggId, name] of [[1, 'Root'], [2, 'Azul'], [1, 'Root']] as const) {
      const id = await plays.start({ bggId }, name);
      await plays.finish(id, p => p, null);
      await new Promise(r => setTimeout(r, 2));
    }
    await plays.start({ bggId: 3 }, 'Running');
    await vi.waitFor(() => expect(plays.recent()).toHaveLength(3));
    expect(plays.recentGames().map(g => g.gameName)).toEqual(['Root', 'Azul']);
  });

  describe('guests', () => {
    it('adds trimmed names, reuses an existing one and refuses blanks', async () => {
      const sam = await guests.add('  Sam ');
      expect(sam.name).toBe('Sam');
      expect((await guests.add('sam')).id).toBe(sam.id);
      await expect(guests.add('  ')).rejects.toThrow('A name is required.');
    });

    it("can't remove a guest who is in a play, and renaming leaves old plays alone", async () => {
      const sam = await guests.add('Sam');
      const id = await plays.start({ bggId: 1 }, 'Root');
      await plays.update(id, p => ({
        ...p,
        players: [...p.players, { id: 'g', guestId: sam.id, isMe: false, name: 'Sam', score: null, team: null, won: false }],
      }));
      await expect(guests.remove(sam.id)).rejects.toThrow('in a play');
      await guests.rename(sam.id, 'Samantha');
      expect((await stored(id)).players[1].name).toBe('Sam');
      const unused = await guests.add('Lee');
      await guests.remove(unused.id);
      expect(await dbs.current().guests.get(unused.id)).toBeUndefined();
    });
  });

  describe('placeholders', () => {
    it('moves plays when a placeholder is matched, in the same transaction', async () => {
      const placeholders = TestBed.inject(Placeholders);
      const pid = await placeholders.create('Cascadia?');
      const id = await plays.start({ placeholderId: pid }, 'Cascadia?');
      await dbs.current().games.put(makeGame(295947, 'Cascadia'));
      await placeholders.match(pid, 295947);
      expect(await stored(id)).toMatchObject({ bggId: 295947, placeholderId: null, gameName: 'Cascadia' });
    });

    it('moves plays that arrive after the match, and leaves unmatched ones', async () => {
      TestBed.inject(PlaceholderPlays).start();
      const placeholders = TestBed.inject(Placeholders);
      const matched = await placeholders.create('Matched');
      const open = await placeholders.create('Open');
      await placeholders.match(matched, 42);
      const late = await plays.start({ placeholderId: matched }, 'Matched');
      const stays = await plays.start({ placeholderId: open }, 'Open');
      TestBed.tick();
      await vi.waitFor(async () => expect((await stored(late)).bggId).toBe(42));
      expect((await stored(stays)).placeholderId).toBe(open);
    });
  });
});
