import { DestroyRef, Injectable, Injector, Signal, computed, effect, inject, signal, untracked } from '@angular/core';

import { AppDb, CachedGame } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { NetworkService } from '../sync/network.service';
import { Game, SeenItem } from './game.types';
import { GamesApi, SearchResult } from './games-api';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A request without an answer for this long counts as failed. */
const ANSWER_MS = 15_000;
const SEEN_LIMIT = 10;
const MIN_QUERY = 2;

/** A game's value, with a way to fetch again after `null`. */
export type GameSignal = Signal<CachedGame | null | undefined> & { retry(): void };

/** Game copies, recent views and "seen before" on the device. */
@Injectable({ providedIn: 'root' })
export class GameRepository {
  private readonly api = inject(GamesApi);
  private readonly dbs = inject(DbService);
  private readonly network = inject(NetworkService);
  private readonly injector = inject(Injector);

  async search(q: string): Promise<SearchResult> {
    const db = this.dbs.db();
    const result = await this.api.search(q);
    await this.save(db, [...result.base, ...result.expansions]);
    return result;
  }

  /**
   * `undefined` while the first read or fetch is in progress, `null` when there is no copy and
   * none can be fetched. A failed fetch is repeated after a reconnect or `retry()`. Call in an injection context.
   */
  game(bggId: number): GameSignal {
    const local = liveSignal<CachedGame | null | undefined>(
      async db => (await db.games.get(bggId)) ?? null,
      undefined,
    );
    // The database a fetch failed for (or couldn't store into); reset when the connection drops.
    const failedDb = signal<AppDb | null>(null);
    const retries = signal(0);
    let inFlightDb: AppDb | null = null;
    let run = 0;
    let answerTimer: ReturnType<typeof setTimeout> | undefined;
    // Ends the wait for the latest request. An answer that still comes later is saved, and shown.
    const stopWaiting = () => {
      run++;
      inFlightDb = null;
      clearTimeout(answerTimer);
    };

    effect(() => {
      const copy = local();
      const online = this.network.online();
      const db = this.dbs.db();
      retries();
      untracked(() => {
        if (!online) {
          failedDb.set(null);
          stopWaiting();
          return;
        }
        if (copy === undefined || !db || inFlightDb === db) return;
        if (copy && Date.now() - copy.cachedAt < DAY_MS) return;
        stopWaiting();
        inFlightDb = db;
        const current = run;
        // A stale copy stays as it is; with none, the value becomes null.
        const fail = () => {
          if (current !== run) return;
          stopWaiting();
          failedDb.set(db);
        };
        answerTimer = setTimeout(fail, ANSWER_MS);
        void this.api
          .get(bggId)
          .then(game => this.save(db, [game]))
          .then(
            saved => {
              if (!saved) fail();
              else if (current === run) stopWaiting();
            },
            fail,
          );
      });
    });

    inject(DestroyRef).onDestroy(stopWaiting);

    const game = computed(() => {
      const copy = local();
      if (copy !== null) return copy;
      return !this.network.online() || failedDb() === this.dbs.db() ? null : undefined;
    });
    return Object.assign(game, {
      retry: () => {
        failedDb.set(null);
        retries.update(n => n + 1);
      },
    });
  }

  /** Fetches and saves up to 20 games. Returns the IDs received; the rest aren't on BoardGameGeek. */
  async load(ids: number[]): Promise<number[]> {
    const db = this.dbs.db();
    const games = await this.api.load(ids);
    if (!(await this.save(db, games))) throw new Error("The games couldn't be saved");
    return games.map(game => game.bggId);
  }

  async recordView(bggId: number): Promise<void> {
    await this.dbs.current().recentGames.put({ bggId, viewedAt: Date.now() });
  }

  /**
   * Unmatched placeholders and recently viewed games, newest first, at most 10. Under 2 characters
   * it lists the most recent with no filter. With `includeStored` and 2 or more characters, games
   * on the device that were never opened follow, by name. `undefined` while the device is being
   * read. Call in an injection context.
   */
  seenBefore(
    query: Signal<string>,
    includeStored: Signal<boolean> = signal(false),
  ): Signal<SeenItem[] | undefined> {
    const needle = computed(() => query().trim().toLowerCase());
    const candidates = liveSignal<SeenItem[] | undefined>(async db => {
      const [placeholders, recents] = await Promise.all([
        db.placeholder_games.filter(p => p.matchedBggId === null).toArray(),
        db.recentGames.orderBy('viewedAt').reverse().toArray(),
      ]);
      const games = await db.games.bulkGet(recents.map(r => r.bggId));
      const items: SeenItem[] = [];
      recents.forEach((r, i) => {
        const game = games[i];
        if (game) items.push({ kind: 'game', game, at: r.viewedAt });
      });
      for (const placeholder of placeholders) {
        items.push({ kind: 'placeholder', placeholder, at: Date.parse(placeholder.updatedAt) });
      }
      return items.sort((a, b) => b.at - a.at);
    }, undefined);
    const wantsStored = computed(() => includeStored() && needle().length >= MIN_QUERY);
    const stored = liveSignal<SeenItem[] | undefined>(
      async db => {
        const games = await db.games.toArray();
        return games
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(game => ({ kind: 'game', game, at: game.cachedAt }));
      },
      undefined,
      wantsStored,
    );

    return computed(() => {
      const q = needle();
      const seen = candidates();
      if (!seen) return undefined;
      const matches = (item: SeenItem) =>
        (item.kind === 'game' ? item.game.name : item.placeholder.name).toLowerCase().includes(q);
      const matching = q.length < MIN_QUERY ? seen : seen.filter(matches);
      if (!wantsStored()) return matching.slice(0, SEEN_LIMIT);

      const others = stored();
      if (!others) return matching.length > 0 ? matching.slice(0, SEEN_LIMIT) : undefined;
      const opened = new Set(seen.map(item => (item.kind === 'game' ? item.game.bggId : null)));
      const neverOpened = others.filter(item => item.kind === 'game' && !opened.has(item.game.bggId) && matches(item));
      return [...matching, ...neverOpened].slice(0, SEEN_LIMIT);
    });
  }

  /**
   * Writes only if the database is still the current one. Returns false when the write failed
   * (quota, closed or deleted database); callers decide whether that matters.
   */
  private async save(db: AppDb | null, games: Game[]): Promise<boolean> {
    if (!db || this.dbs.db() !== db) return false;
    const cachedAt = Date.now();
    try {
      await db.games.bulkPut(games.map(g => ({ ...g, cachedAt })));
      return true;
    } catch {
      return false;
    }
  }
}
