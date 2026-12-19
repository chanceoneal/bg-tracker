import {
  Component,
  EnvironmentInjector,
  Injectable,
  computed,
  createEnvironmentInjector,
  effect,
  inject,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { PageTitle } from '../../shell/page-title';
import { AppDb, CachedGame } from '../../sync/app-db';
import { DbService } from '../../sync/db.service';
import { NetworkService } from '../../sync/network.service';
import { BggCreditComponent } from '../bgg-credit';
import { GameRepository, GameSignal } from '../game-repository';
import { GameRef } from '../game.types';
import { formatPlayers, formatRating, formatTime, formatWeight } from './game-format';

type Fact = { label: string; value: string; note: string };

/** Games shown since the app started, so coming back to one renders it at once and can scroll back. */
@Injectable({ providedIn: 'root' })
class ShownGames {
  private db: AppDb | null = null;
  private readonly games = new Map<number, CachedGame>();

  get(db: AppDb | null, bggId: number): CachedGame | undefined {
    return this.db === db ? this.games.get(bggId) : undefined;
  }

  add(db: AppDb | null, game: CachedGame): void {
    if (this.db !== db) this.games.clear();
    this.db = db;
    this.games.set(game.bggId, game);
  }
}

/** `/games/:bggId`: one game from BoardGameGeek, from the copy on the device. */
@Component({
  selector: 'app-game-page',
  imports: [RouterLink, BggCreditComponent],
  templateUrl: './game-page.html',
})
export class GamePageComponent {
  private readonly repo = inject(GameRepository);
  private readonly dbs = inject(DbService);
  private readonly shown = inject(ShownGames);
  private readonly environment = inject(EnvironmentInjector);
  protected readonly online = inject(NetworkService).online;

  /** The router keeps this component when a link leads from one game to another. */
  protected readonly bggId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map(params => Number(params.get('bggId')))),
    { requireSync: true },
  );
  private readonly source = signal<{ bggId: number; game: GameSignal } | null>(null);
  /** The game at this address: `undefined` while it loads, `null` when there is none to show. */
  private readonly live = computed(() => {
    const source = this.source();
    return source?.bggId === this.bggId() ? source.game() : undefined;
  });
  protected readonly game = computed(() => {
    const live = this.live();
    return live === undefined ? this.shown.get(this.dbs.db(), this.bggId()) : live;
  });

  protected readonly facts = computed<Fact[]>(() => {
    const game = this.game();
    if (!game) return [];
    return [
      fact('Players', formatPlayers(game.minPlayers, game.maxPlayers, game.bestPlayers)),
      fact('Time', formatTime(game.minTime, game.maxTime, game.playingTime)),
      fact('Weight', formatWeight(game.weight)),
      fact('BGG rating', formatRating(game.bggRating)),
    ].filter(f => f !== null);
  });
  protected readonly links = computed<{ heading: string; games: GameRef[] }[]>(() => {
    const game = this.game();
    if (!game) return [];
    return [
      { heading: 'Expands', games: game.baseGames },
      { heading: 'Expansions', games: game.expansions },
    ].filter(list => list.games.length > 0);
  });

  private readonly brokenImages = signal<ReadonlySet<string>>(new Set());
  /** At most one: the first that hasn't failed. The large one may not be on the device offline. */
  protected readonly picture = computed(() => {
    const game = this.game();
    return [game?.imageUrl, game?.thumbnailUrl]
      .filter(url => !!url)
      .filter(url => !this.brokenImages().has(url!))
      .slice(0, 1) as string[];
  });

  constructor() {
    inject(PageTitle).follow(computed(() => this.game()?.name ?? null));

    effect(onCleanup => {
      const bggId = this.bggId();
      // Its own injector, so the previous game's queries stop when the address changes.
      const injector = createEnvironmentInjector([], this.environment);
      onCleanup(() => injector.destroy());
      untracked(() => {
        this.source.set({ bggId, game: runInInjectionContext(injector, () => this.repo.game(bggId)) });
      });
    });

    let recorded: object | null = null;
    effect(() => {
      const game = this.live();
      const opening = this.source();
      if (!game) return;
      untracked(() => {
        this.shown.add(this.dbs.db(), game);
        if (recorded === opening) return;
        recorded = opening;
        // Only "Seen before" misses out if this fails, as when the user has just logged out.
        this.repo.recordView(game.bggId).catch(() => {});
      });
    });

    effect(() => {
      if (this.online()) this.brokenImages.set(new Set());
    });
  }

  protected retry(): void {
    this.source()?.game.retry();
  }

  protected imageFailed(url: string): void {
    this.brokenImages.update(broken => new Set(broken).add(url));
  }
}

/** Splits off the part that is shown smaller: `(best 3–4)` or `/ 5`. */
function fact(label: string, text: string | null): Fact | null {
  if (text === null) return null;
  const at = text.search(/ [(/]/);
  return at === -1 ? { label, value: text, note: '' } : { label, value: text.slice(0, at), note: text.slice(at + 1) };
}
