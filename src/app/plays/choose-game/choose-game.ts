import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { GameRepository } from '../../games/game-repository';
import { Game } from '../../games/game.types';
import { Placeholders } from '../../games/placeholders';
import { liveSignal } from '../../sync/live-signal';
import { NetworkService } from '../../sync/network.service';
import { GameThumbComponent } from '../game-thumb';
import { PlayGame, PlaysService } from '../plays.service';
import { ui } from '../ui';

const MIN_QUERY = 2;
const TYPING_DELAY_MS = 400;
const MAX_LOCAL = 30;
const MAX_NAME = 100;

type Option = { key: string; bggId: number | null; placeholderId: string | null; name: string; note: string };

/**
 * `/play/new`: choose the game to log. Games played, Owned, other games on the device and
 * placeholders first, then BoardGameGeek; offline, a typed name becomes a placeholder.
 * `?for=<playId>` changes that play's game instead of starting a play.
 */
@Component({
  selector: 'app-choose-game',
  imports: [GameThumbComponent],
  template: `
    <div [class]="ui.narrow">
      <label class="flex min-h-12 cursor-text items-center gap-2 rounded-xl border px-3 focus-within:ring-2 focus-within:ring-blue-500
                    border-gray-200 bg-white text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400">
        <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
        <span class="sr-only">Search your games or BoardGameGeek</span>
        <input type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Search your games or BoardGameGeek"
          [maxLength]="maxName" [value]="text()" (input)="onInput($event)"
          class="min-h-11 min-w-0 flex-1 bg-transparent text-base text-gray-900 outline-none placeholder:text-gray-500 dark:text-gray-100 dark:placeholder:text-gray-400" />
      </label>
      <p role="status" class="sr-only">{{ status() }}</p>

      @for (section of sections(); track section.heading) {
        <h2 [class]="ui.heading">{{ section.heading }}</h2>
        <ul [class]="ui.card">
          @for (option of section.options; track option.key) {
            <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
              <button type="button" class="flex min-h-14 w-full cursor-pointer items-center gap-3 px-3.5 py-2 text-left"
                [disabled]="busy()" (click)="choose(option)">
                <app-game-thumb [bggId]="option.bggId" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{{ option.name }}</span>
                  @if (option.note) { <span class="block text-[13px]" [class]="ui.muted">{{ option.note }}</span> }
                </span>
              </button>
            </li>
          }
        </ul>
      }

      @if (query().length >= minQuery) {
        @if (!network.online()) {
          <p class="mt-4 text-[13px]" [class]="ui.muted">Searching BoardGameGeek needs a connection.</p>
          <button type="button" [class]="ui.secondary" class="mt-2 w-full" [disabled]="busy()" (click)="addPlaceholder()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i>Add "{{ query() }}" as a placeholder game
          </button>
        } @else if (bgg().state === 'searching') {
          <p class="mt-4 text-center text-[13px]" [class]="ui.muted">Searching BoardGameGeek…</p>
        } @else if (bgg().state === 'failed') {
          <p class="mt-4 text-[13px]" [class]="ui.muted">BoardGameGeek couldn’t be searched just now.</p>
          <button type="button" [class]="ui.secondary" class="mt-2 w-full" [disabled]="busy()" (click)="addPlaceholder()">
            <i class="fa-solid fa-plus" aria-hidden="true"></i>Add "{{ query() }}" as a placeholder game
          </button>
        } @else if (sections().length === 0) {
          <p class="mt-4 text-center text-[13px]" [class]="ui.muted">No games match "{{ query() }}".</p>
        }
      } @else if (sections().length === 0) {
        <p class="mt-4 text-center text-[13px]" [class]="ui.muted">Type a game’s name to find it.</p>
      }
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class ChooseGameComponent {
  private readonly plays = inject(PlaysService);
  private readonly repo = inject(GameRepository);
  private readonly placeholders = inject(Placeholders);
  private readonly router = inject(Router);
  protected readonly network = inject(NetworkService);
  protected readonly ui = ui;
  protected readonly minQuery = MIN_QUERY;
  protected readonly maxName = MAX_NAME;

  /** The play whose game is being changed, if any. */
  private readonly forPlay = inject(ActivatedRoute).snapshot.queryParamMap.get('for');
  protected readonly text = signal('');
  protected readonly query = computed(() => this.text().trim());
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly bgg = signal<{ state: 'idle' | 'searching' | 'failed' } | { state: 'done'; q: string; games: Game[] }>({ state: 'idle' });
  private timer?: ReturnType<typeof setTimeout>;
  private run = 0;

  /** Every game on the device a play could be of, in the order they are offered. */
  private readonly local = liveSignal<{ played: Option[]; owned: Option[]; other: Option[] }>(async db => {
    const [plays, owned, games, placeholders] = await Promise.all([
      db.plays.toArray(),
      db.collection_entries.where('list').equals('owned').toArray(),
      db.games.toArray(),
      db.placeholder_games.filter(p => p.matchedBggId === null).toArray(),
    ]);
    const played = new Map<string, Option>();
    for (const play of plays.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))) {
      const option = play.bggId !== null ? gameOption(play.bggId, play.gameName, 'Played') : placeholderOption(play.placeholderId!, play.gameName);
      if (!played.has(option.key)) played.set(option.key, option);
    }
    const byName = (a: Option, b: Option) => a.name.localeCompare(b.name);
    return {
      played: [...played.values()],
      owned: owned.map(e => gameOption(e.bggId, e.name, 'Owned')).sort(byName),
      other: [
        ...games.map(g => gameOption(g.bggId, g.name, g.year ? String(g.year) : '')).sort(byName),
        ...placeholders.map(p => placeholderOption(p.id, p.name)).sort(byName),
      ],
    };
  }, { played: [], owned: [], other: [] });

  protected readonly sections = computed(() => {
    const { played, owned, other } = this.local();
    const needle = this.query().toLowerCase();
    const seen = new Set<string>();
    const pick = (options: Option[], limit: number) => {
      const kept: Option[] = [];
      for (const option of options) {
        if (kept.length >= limit) break;
        if (seen.has(option.key) || (needle && !option.name.toLowerCase().includes(needle))) continue;
        seen.add(option.key);
        kept.push(option);
      }
      return kept;
    };
    const sections: { heading: string; options: Option[] }[] = [];
    if (!needle) {
      sections.push({ heading: 'Played recently', options: pick(played, 8) }, { heading: 'Owned', options: pick(owned, Infinity) });
    } else {
      sections.push({ heading: 'Your games', options: pick([...played, ...owned, ...other], MAX_LOCAL) });
      const result = this.bgg();
      if (result.state === 'done' && result.q === this.query()) {
        sections.push({ heading: 'BoardGameGeek', options: pick(result.games.map(g => gameOption(g.bggId, g.name, g.year ? String(g.year) : '')), Infinity) });
      }
    }
    return sections.filter(s => s.options.length > 0);
  });

  protected readonly status = computed(() => (this.bgg().state === 'searching' ? 'Searching BoardGameGeek' : ''));

  constructor() {
    effect(() => {
      const online = this.network.online();
      untracked(() => (online ? this.schedule(0) : this.bgg.set({ state: 'idle' })));
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.run++;
    });
  }

  protected onInput(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value.slice(0, MAX_NAME));
    this.error.set('');
    this.schedule(TYPING_DELAY_MS);
  }

  protected choose(option: Option): Promise<void> {
    const game: PlayGame = option.bggId !== null ? { bggId: option.bggId } : { placeholderId: option.placeholderId! };
    return this.use(game, option.name);
  }

  protected async addPlaceholder(): Promise<void> {
    const name = this.query();
    if (!name || this.busy()) return;
    this.busy.set(true);
    try {
      const id = await this.placeholders.create(name);
      this.busy.set(false);
      await this.use({ placeholderId: id }, name);
    } catch {
      this.error.set('The placeholder couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  private async use(game: PlayGame, name: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      if (this.forPlay) {
        await this.plays.update(this.forPlay, play => ({
          ...play,
          bggId: game.bggId ?? null,
          placeholderId: game.placeholderId ?? null,
          gameName: name,
        }));
        await this.router.navigate(['/plays', this.forPlay], { replaceUrl: true });
      } else {
        const id = await this.plays.start(game, name);
        await this.router.navigate(['/play', id], { replaceUrl: true });
      }
    } catch {
      this.error.set(this.forPlay ? 'The game couldn’t be changed. Try again.' : 'The play couldn’t be started. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    const q = this.query();
    if (q.length < MIN_QUERY || !this.network.online()) {
      this.run++;
      this.bgg.set({ state: 'idle' });
      return;
    }
    this.timer = setTimeout(() => void this.search(q), delay);
  }

  private async search(q: string): Promise<void> {
    const run = ++this.run;
    this.bgg.set({ state: 'searching' });
    try {
      const result = await this.repo.search(q);
      if (run === this.run) this.bgg.set({ state: 'done', q, games: [...result.base, ...result.expansions] });
    } catch {
      if (run === this.run) this.bgg.set({ state: 'failed' });
    }
  }
}

const gameOption = (bggId: number, name: string, note: string): Option => ({ key: `g${bggId}`, bggId, placeholderId: null, name, note });
const placeholderOption = (id: string, name: string): Option => ({ key: `p${id}`, bggId: null, placeholderId: id, name, note: 'Placeholder' });
