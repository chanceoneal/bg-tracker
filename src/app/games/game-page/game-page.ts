import {
  Component,
  EnvironmentInjector,
  Injectable,
  computed,
  createEnvironmentInjector,
  effect,
  inject,
  linkedSignal,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { ownedExpansions, playersWithExpansions } from '../../collection/collection-rows';
import { CollectionService } from '../../collection/collection.service';
import { GameIdentity } from '../../collection/collection.types';
import { ListButtonsComponent } from '../../collection/list-buttons';
import { GameRatingsComponent } from '../../friends/game-ratings';
import { PageTitle } from '../../shell/page-title';
import { AppDb, CachedGame } from '../../sync/app-db';
import { DbService } from '../../sync/db.service';
import { NetworkService } from '../../sync/network.service';
import { BggCreditComponent } from '../bgg-credit';
import { GameRepository, GameSignal } from '../game-repository';
import { GameRef } from '../game.types';
import { formatPlayers, formatRating, formatTime, formatWeight } from './game-format';
import { LogPlayButtonComponent } from '../../plays/log-play-button';
import { ScoresheetLinkComponent } from '../../plays/scoresheet-link';
import { GameRecordComponent } from '../../stats/game-record';

type Fact = { label: string; value: string; note: string; extra?: string };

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
  imports: [RouterLink, BggCreditComponent, ListButtonsComponent, LogPlayButtonComponent, ScoresheetLinkComponent, GameRatingsComponent, GameRecordComponent],
  templateUrl: './game-page.html',
})
export class GamePageComponent {
  private readonly repo = inject(GameRepository);
  private readonly dbs = inject(DbService);
  private readonly shown = inject(ShownGames);
  private readonly collection = inject(CollectionService);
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
    const players = fact('Players', formatPlayers(game.minPlayers, game.maxPlayers, game.bestPlayers));
    const withYours = this.playersWithYours();
    return [
      players && withYours ? { ...players, extra: `${withYours} with yours` } : players,
      fact('Time', formatTime(game.minTime, game.maxTime, game.playingTime)),
      fact('Weight', formatWeight(game.weight)),
      fact('BGG rating', formatRating(game.bggRating)),
    ].filter(f => f !== null);
  });

  private readonly owned = computed(
    () => new Map((this.collection.entries() ?? []).filter(e => e.list === 'owned').map(e => [e.bggId, e.kind])),
  );
  /** The player range with the user's expansions, when they change it. */
  private readonly playersWithYours = computed(() => {
    const game = this.game();
    if (!game) return null;
    const games = new Map(this.collection.games()).set(game.bggId, game);
    const mine = ownedExpansions(this.owned(), games).get(game.bggId) ?? [];
    const { min, max } = playersWithExpansions(game, mine.map(id => games.get(id)));
    return min === game.minPlayers && max === game.maxPlayers ? null : formatPlayers(min, max, []);
  });
  /** What was owned when the page opened, so an expansion doesn't jump away when its button is used. */
  private readonly ownedAtOpen = linkedSignal<{ bggId: number; ready: boolean }, ReadonlySet<number>>({
    source: () => ({ bggId: this.bggId(), ready: this.collection.entries() !== undefined }),
    computation: (source, previous) =>
      previous?.source.ready && previous.source.bggId === source.bggId
        ? previous.value
        : new Set(untracked(this.owned).keys()),
  });

  protected readonly links = computed<{ heading: string; games: GameRef[]; canOwn: boolean }[]>(() => {
    const game = this.game();
    if (!game) return [];
    const owned = this.ownedAtOpen();
    return [
      { heading: 'Expands', games: game.baseGames, canOwn: false },
      {
        heading: 'Expansions',
        games: [...game.expansions].sort((a, b) => Number(owned.has(b.bggId)) - Number(owned.has(a.bggId))),
        canOwn: true,
      },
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

  protected expansion(ref: GameRef): GameIdentity {
    return { ...ref, kind: 'expansion' };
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
