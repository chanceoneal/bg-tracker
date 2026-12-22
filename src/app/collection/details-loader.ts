import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';

import { GameRepository } from '../games/game-repository';
import { AuthService } from '../services/auth.service';
import { AppDb } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { NetworkService } from '../sync/network.service';

const LOCK_NAME = 'bg-tracker-details';
/** The most the server loads per request. */
const BATCH = 20;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PAUSE_MS = 60_000;

/** A game on any list, whether it is on the user's own, and when its stored copy was saved. */
type Listed = { bggId: number; mine: boolean; cachedAt: number | null };

/**
 * Loads the details of games on the user's and their friends' lists, and brought to a game night, that this device has no copy of, or an old one:
 * after an import, and when entries arrive from another device.
 */
@Injectable({ providedIn: 'root' })
export class DetailsLoader {
  private readonly repo = inject(GameRepository);
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly network = inject(NetworkService);
  private readonly injector = inject(Injector);

  private readonly listed = liveSignal(readListed, []);
  /** Games the server left out. They aren't asked for again until the app restarts. */
  private readonly unknown = signal<ReadonlySet<number>>(new Set());
  private readonly running = signal(false);
  private readonly paused = signal(false);
  private started = false;

  /** How many of the user's own listed games have their details; null when none is missing. */
  readonly progress = computed(() => {
    const listed = this.listed().filter(game => game.mine);
    const missing = listed.filter(game => game.cachedAt === null && !this.unknown().has(game.bggId)).length;
    return missing === 0 ? null : { loaded: listed.length - missing, total: listed.length };
  });

  /** Call once at app start. */
  start(): void {
    if (this.started) return;
    this.started = true;
    effect(
      () => {
        const db = this.dbs.db();
        if (!db || !this.allowed() || this.running() || this.paused()) return;
        if (this.wanted(this.listed()).length === 0) return;
        untracked(() => void this.run(db));
      },
      { injector: this.injector },
    );
  }

  private allowed(): boolean {
    return this.network.online() && !this.auth.sessionExpired();
  }

  private async run(db: AppDb): Promise<void> {
    this.running.set(true);
    try {
      if (typeof navigator !== 'undefined' && navigator.locks) {
        await navigator.locks.request(LOCK_NAME, () => this.loadAll(db));
      } else {
        await this.loadAll(db);
      }
    } catch {
      // Busy, rate limited, no connection or no room: the rows show what is known meanwhile.
      if (this.dbs.db() === db) this.pause();
    } finally {
      this.running.set(false);
    }
  }

  private async loadAll(db: AppDb): Promise<void> {
    while (this.dbs.db() === db && this.allowed()) {
      // Read again each time: another tab may have loaded some while this one waited for the lock.
      const batch = this.wanted(await readListed(db)).slice(0, BATCH);
      if (batch.length === 0) return;
      const received = new Set(await this.repo.load(batch));
      const left = batch.filter(bggId => !received.has(bggId));
      if (left.length > 0) this.unknown.update(unknown => new Set([...unknown, ...left]));
    }
  }

  /** The user's missing games first, then friends', then old copies. */
  private wanted(listed: Listed[]): number[] {
    const askable = listed.filter(game => !this.unknown().has(game.bggId));
    const oldest = Date.now() - MAX_AGE_MS;
    return [
      ...askable.filter(game => game.cachedAt === null && game.mine),
      ...askable.filter(game => game.cachedAt === null && !game.mine),
      ...askable.filter(game => game.cachedAt !== null && game.cachedAt < oldest),
    ].map(game => game.bggId);
  }

  private pause(): void {
    this.paused.set(true);
    setTimeout(() => this.paused.set(false), PAUSE_MS);
  }
}

async function readListed(db: AppDb): Promise<Listed[]> {
  const mine = new Set((await db.collection_entries.toArray()).map(entry => entry.bggId));
  const others = [...(await db.friend_entries.toArray()), ...(await db.night_games.toArray())];
  const bggIds = [...new Set([...mine, ...others.map(entry => entry.bggId)])];
  const games = await db.games.bulkGet(bggIds);
  return bggIds.map((bggId, i) => ({ bggId, mine: mine.has(bggId), cachedAt: games[i]?.cachedAt ?? null }));
}
