import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { BggCreditComponent } from '../../games/bgg-credit';
import { formatPlayers } from '../../games/game-page/game-format';
import { GameThumbComponent } from '../../plays/game-thumb';
import { PlaysService } from '../../plays/plays.service';
import { ui } from '../../plays/ui';
import { DbService } from '../../sync/db.service';
import { liveSignal } from '../../sync/live-signal';
import { listNames } from '../night-text';
import { NightsService } from '../nights.service';
import {
  Candidate,
  FilterName,
  Filters,
  Missing,
  NO_FILTERS,
  RatingFilter,
  Weight,
  applyFilters,
  blocking,
  cleared,
  fitsWith,
  pickRandom,
  playerCount,
} from '../picker';
import { SharePromptComponent } from '../share-prompt';
import { TableService } from '../table.service';

const MISSING: Record<Missing, string> = { players: 'player count', time: 'play time', weight: 'weight' };

/** `/night/:id/pick`: tonight's games that fit, or one at random. Choosing one starts a play with everyone there. */
@Component({
  selector: 'app-picker-page',
  imports: [RouterLink, GameThumbComponent, BggCreditComponent, SharePromptComponent],
  providers: [TableService],
  templateUrl: './picker-page.html',
})
export class PickerPageComponent {
  protected readonly table = inject(TableService);
  protected readonly plays = inject(PlaysService);
  private readonly dbs = inject(DbService);
  private readonly router = inject(Router);
  protected readonly ui = ui;
  protected readonly step = 'grid size-11 cursor-pointer place-items-center rounded-lg border border-gray-200 bg-white disabled:opacity-40 dark:border-gray-700 dark:bg-gray-800';
  protected readonly times = [30, 45, 60, 90, null].map(value => ({ value, label: value === null ? 'Any' : `${value}m` }));
  protected readonly weights: { value: Weight; label: string }[] = [
    { value: 'light', label: 'Light' },
    { value: 'medium', label: 'Medium' },
    { value: 'heavy', label: 'Heavy' },
  ];
  protected readonly ratings: { value: RatingFilter; label: string }[] = [
    { value: 'any', label: 'Any' },
    { value: 'good', label: '7+' },
    { value: 'new', label: 'Not played yet' },
  ];
  protected readonly clearText: Record<FilterName, string> = {
    players: 'Allow any number of players',
    minutes: 'Allow any time',
    weights: 'Allow any weight',
    rating: 'Allow any rating',
    wanted: 'Include games nobody asked for',
  };

  private readonly chosen = signal<Filters | null>(null);
  /** What this phone was last set to, for whichever night. */
  private readonly stored = liveSignal(async db => (await db.meta.get('nightFilters'))?.value as { nightId: string; filters: Filters } | undefined, undefined);
  protected readonly filters = computed<Filters>(() => {
    const stored = this.stored();
    return this.chosen() ?? (stored && stored.nightId === this.table.night()?.id ? stored.filters : NO_FILTERS);
  });
  private readonly people = computed(() => this.table.night()?.people.length ?? 0);
  protected readonly count = computed(() => playerCount(this.filters(), this.people()));
  protected readonly picked = computed(() => {
    const games = this.table.games();
    return games && applyFilters(games, this.filters(), this.count());
  });
  protected readonly wanted = computed(() => this.picked()?.matches.filter(game => game.wantedBy > 0) ?? []);
  protected readonly blocked = computed(() => blocking(this.table.games() ?? [], this.filters(), this.people()));

  /** The game in the sheet, and whether it was picked at random. */
  protected readonly shown = signal<Candidate | null>(null);
  protected readonly rolled = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly sheet = viewChild<ElementRef<HTMLElement>>('sheet');

  constructor() {
    inject(NightsService).watch();
    effect(() => this.sheet()?.nativeElement.focus());
  }

  protected chip(on: boolean): string {
    return `${ui.chip} ${on ? ui.chipOn : ui.chipOff}`;
  }

  protected set(change: Partial<Filters>): void {
    const filters = { ...this.filters(), ...change };
    this.chosen.set(filters);
    const [night, db] = [this.table.night(), this.dbs.db()];
    // Only a convenience: the filters on screen work without it.
    if (night) void db?.meta.put({ key: 'nightFilters', value: { nightId: night.id, filters } }).catch(() => {});
  }

  /** From any number, the first step goes back to the people there. */
  protected players(step: number): void {
    const count = this.count();
    this.set({ players: count === null ? 'auto' : Math.min(20, Math.max(1, count + step)) });
  }

  protected weight(value: Weight): void {
    const weights = this.filters().weights;
    this.set({ weights: weights.includes(value) ? weights.filter(w => w !== value) : [...weights, value] });
  }

  protected clear(filter: FilterName): void {
    this.set(cleared(this.filters(), filter));
  }

  protected clearAll(): void {
    this.set({ ...NO_FILTERS, players: null });
  }

  protected details(game: Candidate): string {
    const players = formatPlayers(game.base.min, game.base.max, []);
    return [
      players && `${players} ${players === '1' ? 'player' : 'players'}`,
      game.time && (game.time.ours ? `our avg ${game.time.minutes} min` : `${game.time.minutes} min`),
      game.weight !== null && `weight ${game.weight.toFixed(1)}`,
      game.rating && `★ ${game.rating.average.toFixed(1)}${game.rating.count > 1 ? ` from ${game.rating.count}` : ''}`,
    ].filter(Boolean).join(' · ');
  }

  protected labels(game: Candidate): string {
    const count = this.count();
    const expansion = count === null ? null : fitsWith(game, count);
    return [
      expansion && `with ${expansion}`,
      count !== null && game.best.includes(count) && `Best with ${count}`,
      game.playedTonight && 'Played tonight',
    ].filter(Boolean).join(' · ');
  }

  protected missing(missing: Missing[]): string {
    return `No ${listNames(missing.map(m => MISSING[m])).replace(' and ', ' or ')} known`;
  }

  protected roll(): void {
    const game = pickRandom(this.picked()?.matches ?? [], this.rolled() ? (this.shown()?.bggId ?? null) : null);
    if (!game) return;
    this.rolled.set(true);
    this.shown.set(game);
  }

  protected close(): void {
    this.shown.set(null);
    this.rolled.set(false);
    this.error.set('');
  }

  protected async play(game: Candidate): Promise<void> {
    const night = this.table.night();
    if (!night || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const id = await this.plays.start({ bggId: game.bggId }, game.name, night);
      await this.router.navigate(['/play', id]);
    } catch {
      this.error.set('The play couldn’t be started. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
