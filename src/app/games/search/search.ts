import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  Injectable,
  Injector,
  computed,
  effect,
  inject,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { AppDb } from '../../sync/app-db';
import { DbService } from '../../sync/db.service';
import { NetworkService } from '../../sync/network.service';
import { BggCreditComponent } from '../bgg-credit';
import { GameRepository } from '../game-repository';
import { Game, SeenItem } from '../game.types';
import { SearchResult } from '../games-api';
import { Placeholders } from '../placeholders';

const MIN_QUERY = 2;
/** The server's limit for a placeholder's name, which the text may become. */
const MAX_QUERY = 100;
const TYPING_DELAY_MS = 300;
/** A request can get no answer while the browser still says it is online; no event follows then. */
const RETRY_MS = 10_000;

type Outcome =
  | { kind: 'searching' }
  | { kind: 'unreachable' }
  | { kind: 'failed'; message: string }
  | { kind: 'done'; result: SearchResult };

/** What the screen last showed, so coming back from a game renders it at once and can scroll back. */
@Injectable({ providedIn: 'root' })
class LastSearch {
  results: { db: AppDb | null; q: string; result: SearchResult } | null = null;
  seen: { db: AppDb | null; q: string; items: SeenItem[] } | null = null;
}

/** `/games?q=<text>&match=<placeholderId>`: finds games on the device and on BoardGameGeek. */
@Component({
  selector: 'app-search',
  imports: [NgTemplateOutlet, RouterLink, BggCreditComponent],
  templateUrl: './search.html',
})
export class SearchComponent {
  private readonly repo = inject(GameRepository);
  private readonly placeholders = inject(Placeholders);
  private readonly network = inject(NetworkService);
  private readonly dbs = inject(DbService);
  private readonly last = inject(LastSearch);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);

  protected readonly headingClass =
    'mt-[18px] mb-2 text-[13px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400';
  /** One column on phones, two from the side menu's width up. */
  protected readonly listClass =
    'rounded-[14px] border px-3.5 nav:grid nav:grid-cols-2 nav:gap-x-6 ' +
    'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800';
  /** No line under the last row, which in two columns can hold two games. */
  protected readonly itemClass =
    'min-w-0 border-b border-gray-200 last:border-b-0 nav:nth-last-2:odd:border-b-0 dark:border-gray-700';
  protected readonly rowClass = 'flex w-full items-center gap-3 py-2.5 text-left';
  protected readonly boxClass =
    'rounded-[14px] border border-dashed px-4 py-[26px] text-center wrap-anywhere ' +
    'border-gray-300 text-gray-500 dark:border-gray-700 dark:text-gray-400';

  protected readonly maxLength = MAX_QUERY;
  protected readonly text = signal('');
  protected readonly query = computed(() => this.text().trim());

  /** The latest search. It counts only while the box still holds its query. */
  private readonly latest = signal<{ q: string; outcome: Outcome } | null>(null);
  /** Null under 2 characters, where there is nothing to search for. */
  protected readonly outcome = computed<Outcome | null>(() => {
    const q = this.query();
    if (q.length < MIN_QUERY) return null;
    if (!this.network.online()) return { kind: 'unreachable' };
    const latest = this.latest();
    return latest?.q === q ? latest.outcome : { kind: 'searching' };
  });
  protected readonly status = computed(() => {
    const outcome = this.outcome();
    switch (outcome?.kind) {
      case undefined:
        return '';
      case 'searching':
        return 'Searching BoardGameGeek';
      case 'unreachable':
        return 'Searching BoardGameGeek needs a connection';
      case 'failed':
        return outcome.message;
      case 'done': {
        const count = outcome.result.base.length + outcome.result.expansions.length;
        return `${count} ${count === 1 ? 'result' : 'results'} from BoardGameGeek`;
      }
    }
  });

  private readonly liveSeen = this.repo.seenBefore(
    this.query,
    computed(() => this.outcome()?.kind === 'unreachable'),
  );
  /** `undefined` while the device is being read and there is nothing to show from last time. */
  protected readonly seen = computed(() => {
    const live = this.liveSeen();
    if (live) return live;
    const last = this.last.seen;
    return last && last.db === this.dbs.db() && last.q === this.query() ? last.items : undefined;
  });

  private readonly matchId = signal<string | null>(null);
  private readonly matchSource = computed(() => {
    const id = this.matchId();
    if (id === null) return null;
    return untracked(() => runInInjectionContext(this.injector, () => this.placeholders.get(id)));
  });
  /** The placeholder to find a game for; null in a normal search, undefined while it loads. */
  protected readonly matching = computed(() => {
    const source = this.matchSource();
    return source ? source() : null;
  });

  protected readonly error = signal('');
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());
  private busy = false;

  private typingTimer?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private run = 0;
  /** The `q` this screen last read from or wrote to the URL. */
  private urlQuery: string | null = null;

  constructor() {
    const results = this.last.results;
    if (results && results.db === this.dbs.db()) {
      this.latest.set({ q: results.q, outcome: { kind: 'done', result: results.result } });
    }

    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      this.matchId.set(params.get('match'));
      const q = params.get('q') ?? '';
      if (q === this.urlQuery) return;
      this.urlQuery = q;
      clearTimeout(this.typingTimer);
      this.text.set(q.slice(0, MAX_QUERY));
      this.search();
    });

    effect(() => {
      const online = this.network.online();
      untracked(() => {
        if (online) {
          this.brokenImages.set(new Set());
          this.search();
        } else {
          this.abandon();
        }
      });
    });

    effect(() => {
      const items = this.liveSeen();
      if (items) this.last.seen = { db: this.dbs.db(), q: this.query(), items };
    });

    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.typingTimer);
      this.abandon();
    });
  }

  protected onInput(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
    this.error.set('');
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.settle(), TYPING_DELAY_MS);
  }

  /** The text is final for now: keep it in the URL and search for it. */
  protected settle(): void {
    clearTimeout(this.typingTimer);
    this.search();

    const q = this.query();
    const current = this.router.currentNavigation();
    // Writing the URL would cancel a page that is being opened.
    if (q === this.urlQuery || (current && !current.extras.replaceUrl)) return;
    this.urlQuery = q;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: q || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      scroll: 'manual',
    });
  }

  protected async addPlaceholder(): Promise<void> {
    const name = this.query();
    await this.saveOnce("The placeholder couldn't be saved. Try again.", async () => {
      const id = await this.placeholders.create(name);
      return ['/games/p', id];
    });
  }

  protected async choose(game: Game): Promise<void> {
    const id = this.matchId();
    if (id === null) return;
    await this.saveOnce("The match couldn't be saved. Try again.", async () => {
      await this.placeholders.match(id, game.bggId);
      return ['/games', game.bggId];
    });
  }

  protected imageFailed(url: string): void {
    this.brokenImages.update(broken => new Set(broken).add(url));
  }

  protected details(game: Game): string {
    const expands = game.kind === 'expansion' ? game.baseGames.map(base => base.name).join(', ') : '';
    return [game.year, expands && `expands ${expands}`].filter(part => part !== null && part !== '').join(' · ');
  }

  /** Saves and opens the page it returns. A second tap while that is going on does nothing. */
  private async saveOnce(failure: string, save: () => Promise<unknown[]>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error.set('');
    try {
      const target = await save();
      await this.router.navigate(target);
    } catch {
      this.error.set(failure);
    } finally {
      this.busy = false;
    }
  }

  /** Searches for the text in the box, unless its answer is here or on its way. */
  private search(): void {
    const q = this.query();
    if (q.length < MIN_QUERY || !this.network.online()) return;
    const latest = this.latest();
    if (latest?.q === q && (latest.outcome.kind === 'done' || latest.outcome.kind === 'searching')) return;
    this.latest.set({ q, outcome: { kind: 'searching' } });
    void this.request(q);
  }

  private async request(q: string): Promise<void> {
    clearTimeout(this.retryTimer);
    const run = ++this.run;
    let outcome: Outcome;
    try {
      outcome = { kind: 'done', result: await this.repo.search(q) };
    } catch (error) {
      outcome = failure(error);
    }
    if (run !== this.run) return;

    this.latest.set({ q, outcome });
    if (outcome.kind === 'done') this.last.results = { db: this.dbs.db(), q, result: outcome.result };
    if (outcome.kind === 'unreachable') {
      // Quietly: the message stays until there is an answer.
      this.retryTimer = setTimeout(() => {
        if (this.network.online() && this.query() === q) void this.request(q);
      }, RETRY_MS);
    }
  }

  /** Drops a request in progress, so the same query can be searched again. */
  private abandon(): void {
    clearTimeout(this.retryTimer);
    this.run++;
    if (this.latest()?.outcome.kind === 'searching') this.latest.set(null);
  }
}

function failure(error: unknown): Outcome {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return { kind: 'unreachable' };
    const message: unknown = error.error?.error;
    if (typeof message === 'string') return { kind: 'failed', message };
  }
  return { kind: 'failed', message: 'The search failed, try again shortly' };
}
