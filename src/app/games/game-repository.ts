import { Injectable, Injector, Signal, computed, effect, inject, signal, untracked } from '@angular/core';

import { CachedGame } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { NetworkService } from '../sync/network.service';
import { Game, SeenItem } from './game.types';
import { GamesApi, SearchResult } from './games-api';

const DAY_MS = 24 * 60 * 60 * 1000;
const SEEN_LIMIT = 10;
const MIN_QUERY = 2;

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
   * none can be fetched. Call in an injection context.
   */
  game(bggId: number): Signal<CachedGame | null | undefined> {
    const local = liveSignal<CachedGame | null | undefined>(
      async db => (await db.games.get(bggId)) ?? null,
      undefined,
    );
    // True once a fetch for the current connection failed; reset when the connection drops.
    const failed = signal(false);
    let inFlight = false;

    effect(() => {
      const copy = local();
      const online = this.network.online();
      const db = this.dbs.db();
      untracked(() => {
        if (!online) {
          failed.set(false);
          return;
        }
        if (copy === undefined || !db || inFlight) return;
        if (copy && Date.now() - copy.cachedAt < DAY_MS) return;
        inFlight = true;
        void this.api
          .get(bggId)
          .then(game => this.save(db, [game]))
          .catch(() => {
            // A stale copy stays as it is; with none, the value becomes null.
            if (this.dbs.db() === db) failed.set(true);
          })
          .finally(() => {
            inFlight = false;
          });
      });
    });

    return computed(() => {
      const copy = local();
      if (copy !== null) return copy;
      return !this.network.online() || failed() ? null : undefined;
    });
  }

  async recordView(bggId: number): Promise<void> {
    await this.dbs.current().recentGames.put({ bggId, viewedAt: Date.now() });
  }

  /**
   * Unmatched placeholders and recently viewed games, newest first, at most 10. Under 2 characters
   * it lists the most recent with no filter. Call in an injection context.
   */
  seenBefore(query: Signal<string>): Signal<SeenItem[]> {
    const candidates = liveSignal<SeenItem[]>(async db => {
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
    }, []);

    return computed(() => {
      const q = query().trim().toLowerCase();
      const all = candidates();
      const matching =
        q.length < MIN_QUERY
          ? all
          : all.filter(item => (item.kind === 'game' ? item.game.name : item.placeholder.name).toLowerCase().includes(q));
      return matching.slice(0, SEEN_LIMIT);
    });
  }

  /** Writes only if the database is still the current one; a closed or deleted one is skipped. */
  private async save(db: ReturnType<DbService['db']>, games: Game[]): Promise<void> {
    if (!db || this.dbs.db() !== db || games.length === 0) return;
    const cachedAt = Date.now();
    try {
      await db.games.bulkPut(games.map(g => ({ ...g, cachedAt })));
    } catch {
      // The database was closed or deleted while the request was out.
    }
  }
}
