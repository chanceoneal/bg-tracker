import { Injectable, Signal, computed, inject } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { AppDb } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { Change, SyncStore } from '../sync/sync-store';
import { findDuplicates } from './duplicates';
import { GuestsService } from './guests.service';
import { HistoryPlay, Play, PlayPlayer, SharedPlay } from './play.types';
import { PlayMarksService } from './play-marks.service';
import { playedOnFor } from './play-times';
import { RatingsService } from './ratings.service';

/** The game a play is of: a BoardGameGeek game or a placeholder. */
export type PlayGame = { bggId: number; placeholderId?: undefined } | { placeholderId: string; bggId?: undefined };
export type RecentGame = { bggId: number | null; placeholderId: string | null; gameName: string };

const RECENT_PLAYS = 5;
const RECENT_GAMES = 8;

const newest = (a: Play, b: Play) =>
  b.playedOn.localeCompare(a.playedOn) || (b.createdAt ?? b.updatedAt).localeCompare(a.createdAt ?? a.updatedAt);

/** Logging plays: every write goes through SyncStore, in one transaction with what it read. */
@Injectable({ providedIn: 'root' })
export class PlaysService {
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);
  private readonly ratings = inject(RatingsService);
  private readonly guests = inject(GuestsService);
  private readonly marks = inject(PlayMarksService);

  /** `undefined` while loading. */
  readonly plays = liveSignal<Play[] | undefined>(db => db.plays.toArray(), undefined);
  /** Running plays, newest first. */
  readonly inProgress = computed(() =>
    (this.plays() ?? [])
      .filter(p => p.status === 'in_progress')
      .sort((a, b) => (b.createdAt ?? b.updatedAt).localeCompare(a.createdAt ?? a.updatedAt)),
  );
  readonly finished = computed(() => (this.plays() ?? []).filter(p => p.status === 'finished').sort(newest));
  /** Every play friends have shared, hidden ones too. `undefined` while loading. */
  readonly allShared = liveSignal<SharedPlay[] | undefined>(db => db.shared_plays.toArray(), undefined);
  readonly shared = computed(() => {
    // Without the marks yet, a hidden play would flash up.
    if (this.marks.marks() === undefined) return [];
    const hidden = this.marks.hidden();
    return (this.allShared() ?? []).filter(p => !hidden.has(p.id));
  });
  /** The user's finished plays and those friends shared, newest first. */
  readonly history = computed<HistoryPlay[]>(() => [...this.finished(), ...this.shared()].sort(newest));
  readonly recent = computed(() => this.history().slice(0, RECENT_PLAYS));
  /** Plays that look like one play logged twice. */
  readonly duplicates = computed(() => {
    const me = this.auth.user()?.id;
    return me ? findDuplicates(this.finished(), this.shared(), this.marks.notDuplicates(), me, this.guests.linked()) : [];
  });
  /** The games of the latest finished plays, each once. */
  readonly recentGames = computed<RecentGame[]>(() => {
    const seen = new Set<string>();
    const games: RecentGame[] = [];
    for (const { bggId, placeholderId, gameName } of this.history()) {
      // A friend's placeholder isn't a game this user can start.
      if (bggId === null && placeholderId === null) continue;
      const key = bggId !== null ? `g${bggId}` : `p${placeholderId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      games.push({ bggId, placeholderId, gameName });
      if (games.length === RECENT_GAMES) break;
    }
    return games;
  });

  /** A play a friend shared, hidden or not: `undefined` while loading, `null` when there is none. */
  sharedPlay(id: () => string): Signal<SharedPlay | null | undefined> {
    return computed(() => {
      const shared = this.allShared();
      return shared === undefined ? undefined : (shared.find(p => p.id === id()) ?? null);
    });
  }

  /** `undefined` while loading, `null` when the device has no such play. Call in an injection context. */
  play(id: Signal<string> | string): Signal<Play | null | undefined> {
    const key = typeof id === 'string' ? () => id : id;
    const all = this.plays;
    return computed(() => {
      const plays = all();
      return plays === undefined ? undefined : (plays.find(p => p.id === key()) ?? null);
    });
  }

  /**
   * Creates a play in progress, so it survives a restart from the first tap. Players start as those
   * of the `night` it is started from, else of the user's last play, or just the user; scoring as the game's
   * scoresheet says, else as the last finished play of this game.
   */
  async start(game: PlayGame, gameName: string, night?: { id: string; people: { userId: string | null; name: string }[] }): Promise<string> {
    const db = this.dbs.current();
    const user = this.auth.user()!;
    // A guest at a night is only a name, so each logger has their own guest for them.
    const atNight: PlayPlayer[] = [];
    for (const { userId, name } of night?.people ?? []) {
      const guestId = userId === null ? (await this.guests.add(name)).id : null;
      const isMe = userId === user.id;
      atNight.push({ id: '', userId: isMe ? null : userId, guestId, isMe, name, score: null, team: null, won: false });
    }
    const now = new Date();
    const id = crypto.randomUUID();
    await db.transaction('rw', [db.plays, db.guests, db.friend_links, db.scoresheets, db.outbox], async () => {
      const all = await db.plays.toArray();
      const last = all.reduce<Play | null>((a, b) => (!a || (b.createdAt ?? '') > (a.createdAt ?? '') ? b : a), null);
      const sameGame = all
        .filter(p => p.status === 'finished' && (game.bggId !== undefined ? p.bggId === game.bggId : p.placeholderId === game.placeholderId))
        .sort(newest)[0];
      const sheet = game.bggId !== undefined
        ? await db.scoresheets.where('bggId').equals(game.bggId).first()
        : await db.scoresheets.where('placeholderId').equals(game.placeholderId).first();
      const me: PlayPlayer = { id: '', userId: null, guestId: null, isMe: true, name: user.username, score: null, team: null, won: false };
      const people = atNight.length ? atNight : last?.players.length ? await asFriends(db, last.players) : [me];
      const players = people.map(p => ({
        ...p,
        id: crypto.randomUUID(),
        name: p.isMe ? user.username : p.name,
        score: null,
        team: null,
        won: false,
      }));
      const record: Play = {
        id,
        status: 'in_progress',
        bggId: game.bggId ?? null,
        placeholderId: game.placeholderId ?? null,
        gameName,
        playedOn: playedOnFor(now),
        setupStartedAt: null,
        gameStartedAt: null,
        endedAt: null,
        pauses: [],
        scoring: sheet?.scoring ?? sameGame?.scoring ?? 'highest',
        coopResult: null,
        players,
        notes: null,
        nightId: night?.id ?? null,
        sheet: null,
        turns: null,
        round: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      await this.save(db, [{ op: 'upsert', table: 'plays', record }]);
    });
    return id;
  }

  /** Changes a play from what is stored now, so two quick taps don't lose one. */
  async update(id: string, change: (play: Play) => Play): Promise<void> {
    const db = this.dbs.current();
    await db.transaction('rw', [db.plays, db.outbox], async () => {
      const play = await this.read(db, id);
      const next = change(play);
      if (next !== play) await this.save(db, [{ op: 'upsert', table: 'plays', record: next }]);
    });
  }

  /**
   * Finishes a play and saves the rating with it, all or nothing. `rating` is for BoardGameGeek
   * games only; a value equal to the stored one writes nothing to ratings.
   */
  async finish(id: string, change: (play: Play) => Play, rating: { bggId: number; value: number | null } | null): Promise<void> {
    const db = this.dbs.current();
    const ratingId = rating ? await this.ratings.idFor(rating.bggId) : null;
    await db.transaction('rw', [db.plays, db.ratings, db.outbox], async () => {
      const play = change(await this.read(db, id));
      const changes: Change[] = [{ op: 'upsert', table: 'plays', record: { ...play, status: 'finished' } }];
      if (rating && ratingId) {
        const ratingChange = await this.ratings.change(db, ratingId, rating.bggId, rating.value);
        if (ratingChange) changes.push(ratingChange);
      }
      await this.save(db, changes);
    });
  }

  /** The quickest log: game and players, no times, no scores. */
  saveQuick(id: string): Promise<void> {
    return this.finish(
      id,
      play => ({
        ...play,
        setupStartedAt: null,
        gameStartedAt: null,
        endedAt: null,
        pauses: [],
        scoring: 'none',
        coopResult: null,
        sheet: null,
        turns: null,
        round: null,
        players: play.players.map(p => ({ ...p, score: null, team: null, won: false })),
      }),
      null,
    );
  }

  /** Deletes a play with its photos, kept or waiting to upload. Guests and ratings stay. */
  async delete(id: string): Promise<void> {
    const db = this.dbs.current();
    await db.transaction('rw', [db.plays, db.play_photos, db.photoBlobs, db.photoUploads, db.outbox], async () => {
      const photoIds = (await db.play_photos.where('playId').equals(id).toArray()).map(p => p.id);
      await db.photoBlobs.bulkDelete(photoIds);
      await db.photoUploads.bulkDelete(photoIds);
      await this.save(db, [
        ...photoIds.map((photoId): Change => ({ op: 'remove', table: 'play_photos', id: photoId })),
        { op: 'remove', table: 'plays', id },
      ]);
    });
  }

  private async read(db: AppDb, id: string): Promise<Play> {
    const play = await db.plays.get(id);
    if (!play) throw new Error(`Play ${id} not found`);
    return play;
  }

  private save(db: AppDb, changes: Change[]): Promise<void> {
    // apply reads the current database synchronously when called, so this check leaves no gap.
    if (this.dbs.db() !== db) throw new Error('The user changed while saving');
    return this.store.apply(changes);
  }
}

/** Guests who turned out to be friends join as themselves, each person once. */
async function asFriends(db: AppDb, players: PlayPlayer[]): Promise<PlayPlayer[]> {
  const links = new Map((await db.guests.toArray()).map(g => [g.id, g.linkedUserId]));
  const names = new Map((await db.friend_links.toArray()).filter(l => l.status === 'friends').map(l => [l.friendId, l.friendName]));
  const seen = new Set(players.flatMap(p => (p.userId ? [p.userId] : [])));
  return players.flatMap(player => {
    const friendId = player.guestId ? links.get(player.guestId) : null;
    if (!friendId || !names.has(friendId)) return [player];
    if (seen.has(friendId)) return [];
    seen.add(friendId);
    return [{ ...player, guestId: null, userId: friendId, name: names.get(friendId)! }];
  });
}
