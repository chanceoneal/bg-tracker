import { Location, NgTemplateOutlet } from '@angular/common';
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
import { ActivatedRoute, NavigationStart, Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs';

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
/** A request without an answer for this long counts as unreachable. */
const ANSWER_MS = 15_000;
/** Marks this screen's own URL changes among the router's navigations. */
const QUERY_WRITE = 'search-query-write';

type Outcome =
  | { kind: 'searching' }
  | { kind: 'unreachable' }
  | { kind: 'needs-login' }
  | { kind: 'failed'; message: string }
  | { kind: 'done'; result: SearchResult };

/** What the screen last showed, so coming back from a game renders it at once and can scroll back. */
@Injectable({ providedIn: 'root' })
class LastSearch {
  results: { db: AppDb | null; q: string; result: SearchResult } | null = null;
  /** Never an empty list: that would claim nothing matches while the device is still being read. */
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
  private readonly location = inject(Location);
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
      case 'needs-login':
        return 'Log in to search BoardGameGeek';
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
  private readonly busy = signal(false);
  /**
   * The placeholder to find a game for; null in a normal search, undefined while it loads. One that
   * already has its game is a normal search, except while that match is being saved here.
   */
  protected readonly matching = computed(() => {
    const placeholder = this.matchSource()?.();
    if (this.matchId() === null || placeholder === null) return null;
    return placeholder && placeholder.matchedBggId !== null && !this.busy() ? null : placeholder;
  });

  protected readonly error = signal('');
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());
  /** Kept so that a second try, after its page failed to open, doesn't create another. */
  private created: { name: string; id: string } | null = null;

  private typingTimer?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private answerTimer?: ReturnType<typeof setTimeout>;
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

    this.router.events
      .pipe(
        filter(event => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(event => this.keepQueryInHistory(event));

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
      if (items) {
        this.last.seen = items.length > 0 ? { db: this.dbs.db(), q: this.query(), items } : null;
      }
    });

    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.typingTimer);
      this.abandon();
    });
  }

  protected onInput(event: Event): void {
    const box = event.target as HTMLInputElement;
    // The attribute stops typing; a paste or a script can still get past it.
    if (box.value.length > MAX_QUERY) box.value = box.value.slice(0, MAX_QUERY);
    this.text.set(box.value);
    this.error.set('');
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.settle(), TYPING_DELAY_MS);
  }

  /** The text is final for now: keep it in the URL and search for it. */
  protected settle(): void {
    clearTimeout(this.typingTimer);
    this.search();

    const current = this.router.currentNavigation();
    if (current && current.extras.info !== QUERY_WRITE) {
      // Writing the URL now would cancel the page being opened. Try again in case it doesn't open.
      this.typingTimer = setTimeout(() => this.settle(), TYPING_DELAY_MS);
      return;
    }
    const q = this.query();
    if (q === this.committedQuery()) return;
    this.urlQuery = q;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: q || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
      scroll: 'manual',
      info: QUERY_WRITE,
    });
  }

  protected addPlaceholder(): Promise<void> {
    const name = this.query();
    return this.once(async () => {
      if (this.created?.name !== name) {
        try {
          this.created = { name, id: await this.placeholders.create(name) };
        } catch {
          this.error.set("The placeholder couldn't be saved. Try again.");
          return;
        }
      }
      await this.open(['/games/p', this.created.id]);
    });
  }

  protected choose(game: Game): Promise<void> {
    return this.once(async () => {
      const id = this.matchId();
      if (id === null) return;
      try {
        await this.placeholders.match(id, game.bggId);
      } catch {
        this.error.set("The match couldn't be saved. Try again.");
        return;
      }
      // Replaces this screen in the history: Back shouldn't offer to match it again.
      await this.open(['/games', game.bggId], true);
    });
  }

  protected imageFailed(url: string): void {
    this.brokenImages.update(broken => new Set(broken).add(url));
  }

  protected details(game: Game): string {
    const expands = game.kind === 'expansion' ? game.baseGames.map(base => base.name).join(', ') : '';
    return [game.year, expands && `expands ${expands}`].filter(part => part !== null && part !== '').join(' · ');
  }

  /** A second tap while the first is being handled does nothing. */
  private async once(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } finally {
      this.busy.set(false);
    }
  }

  private async open(target: unknown[], replaceUrl = false): Promise<void> {
    try {
      await this.router.navigate(target, { replaceUrl });
    } catch {
      this.error.set("The page couldn't be opened. Try again.");
    }
  }

  /** The query in the router's URL, which trails the box while typing. */
  private committedQuery(): string {
    return this.route.snapshot.queryParamMap.get('q') ?? '';
  }

  /**
   * A page opened before the URL caught up with the box: put the query in this history entry, so
   * Back returns to it. Done through `Location`, since a router navigation would cancel the page.
   */
  private keepQueryInHistory(event: NavigationStart): void {
    const q = this.query();
    const extras = this.router.currentNavigation()?.extras;
    // On popstate the browser has already moved to another entry.
    if (event.navigationTrigger !== 'imperative' || extras?.replaceUrl || q === this.committedQuery()) return;
    const url = this.router.createUrlTree([], {
      relativeTo: this.route,
      queryParams: { q: q || null },
      queryParamsHandling: 'merge',
    });
    this.location.replaceState(this.router.serializeUrl(url), '', this.location.getState());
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
    this.clearRequestTimers();
    const run = ++this.run;
    // An answer that still comes later is used, unless another request has started by then.
    this.answerTimer = setTimeout(() => this.unreachable(q), ANSWER_MS);
    let outcome: Outcome;
    try {
      outcome = { kind: 'done', result: await this.repo.search(q) };
    } catch (error) {
      outcome = failure(error);
    }
    if (run !== this.run) return;

    this.clearRequestTimers();
    if (outcome.kind === 'unreachable') {
      this.unreachable(q);
      return;
    }
    this.latest.set({ q, outcome });
    if (outcome.kind === 'done') this.last.results = { db: this.dbs.db(), q, result: outcome.result };
  }

  /** Keeps trying, quietly: the message stays until there is an answer. */
  private unreachable(q: string): void {
    this.latest.set({ q, outcome: { kind: 'unreachable' } });
    this.retryTimer = setTimeout(() => {
      if (this.network.online() && this.query() === q) void this.request(q);
    }, RETRY_MS);
  }

  private clearRequestTimers(): void {
    clearTimeout(this.answerTimer);
    clearTimeout(this.retryTimer);
  }

  /** Drops a request in progress, so the same query can be searched again. */
  private abandon(): void {
    this.clearRequestTimers();
    this.run++;
    if (this.latest()?.outcome.kind === 'searching') this.latest.set(null);
  }
}

function failure(error: unknown): Outcome {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return { kind: 'unreachable' };
    if (error.status === 401) return { kind: 'needs-login' };
    const message: unknown = error.error?.error;
    if (typeof message === 'string') return { kind: 'failed', message };
  }
  return { kind: 'failed', message: 'The search failed, try again shortly' };
}
