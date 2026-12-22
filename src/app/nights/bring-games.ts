import { Component, computed, inject, input, signal } from '@angular/core';

import { ownedExpansions } from '../collection/collection-rows';
import { CollectionEntry } from '../collection/collection.types';
import { GameThumbComponent } from '../plays/game-thumb';
import { ui } from '../plays/ui';
import { NightsService } from './nights.service';
import { Table, shelf, shelfOwner } from './picker';

const SHOWN = 50;

/** Ticks games people brought, from the shelves this phone may see. A base game brings its owner's expansions along. */
@Component({
  selector: 'app-bring-games',
  imports: [GameThumbComponent],
  template: `
    <div class="flex flex-wrap gap-2" role="group" aria-label="Whose games">
      @for (person of owners(); track person.id) {
        <button type="button" [class]="ui.chip + ' ' + (person.id === owner() ? ui.chipOn : ui.chipOff)" [attr.aria-pressed]="person.id === owner()"
          (click)="chosen.set(person.id)">{{ person.name }}</button>
      }
    </div>
    @if (owner()) {
      <input #needle type="search" [class]="ui.input" class="mt-3 w-full" placeholder="Filter by name" aria-label="Filter by name" autocomplete="off"
        [value]="filter()" (input)="filter.set(needle.value)" />
      <ul class="mt-3" [class]="ui.card">
        @for (game of rows().slice(0, limit); track game.bggId) {
          <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
            <label class="flex min-h-14 cursor-pointer items-center gap-3 px-3.5 py-2">
              <app-game-thumb [bggId]="game.bggId" />
              <span class="min-w-0 flex-1">
                <span class="block font-semibold wrap-anywhere">{{ game.name }}</span>
                @if (game.kind === 'expansion') { <span class="block text-[13px]" [class]="ui.muted">Expansion</span> }
              </span>
              <input type="checkbox" class="size-5 flex-none accent-blue-600" [checked]="there().has(game.bggId)" [disabled]="busy()" (change)="toggle(game)" />
            </label>
          </li>
        } @empty {
          <li class="px-3.5 py-4 text-center text-[13px]" [class]="ui.muted">{{ filter().trim() ? 'No games match.' : 'No owned games.' }}</li>
        }
      </ul>
      @if (rows().length > limit) {
        <p class="mt-2 text-center text-[13px]" [class]="ui.muted">{{ rows().length - limit }} more. Type a name to find one.</p>
      }
    } @else {
      <p class="text-[13px]" [class]="ui.muted">Nobody else’s games can be seen on this phone.</p>
    }
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class BringGamesComponent {
  private readonly nights = inject(NightsService);
  readonly table = input.required<Table>();
  protected readonly ui = ui;
  protected readonly limit = SHOWN;
  protected readonly chosen = signal<string | null>(null);
  protected readonly filter = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  /** The people there whose shelves can be seen, without the one the night already plays from. */
  protected readonly owners = computed(() => {
    const { night, me, shown } = this.table();
    return night.people.flatMap(p =>
      p.userId && p.userId !== shelfOwner(night) && (p.userId === me || shown.has(p.userId)) ? [{ id: p.userId, name: p.userId === me ? 'You' : p.name }] : [],
    );
  });
  protected readonly owner = computed(() => (this.owners().find(o => o.id === this.chosen()) ?? this.owners()[0])?.id ?? null);
  private readonly shelf = computed(() => (this.owner() ? shelf(this.table(), this.owner()!) : []));
  protected readonly rows = computed(() => {
    const needle = this.filter().trim().toLowerCase();
    return this.shelf().filter(g => g.name.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name));
  });
  protected readonly there = computed(() => new Set(this.table().night.games.map(g => g.bggId)));

  protected async toggle(game: CollectionEntry): Promise<void> {
    const { night, games } = this.table();
    const kinds = new Map(this.shelf().map(g => [g.bggId, games.get(g.bggId)?.kind ?? g.kind]));
    const along = new Set([game.bggId, ...(ownedExpansions(kinds, games).get(game.bggId) ?? [])]);
    this.busy.set(true);
    this.error.set('');
    try {
      if (this.there().has(game.bggId)) await this.nights.unbring(night.games.filter(g => along.has(g.bggId)));
      else await this.nights.bring(night, this.shelf().filter(g => along.has(g.bggId)), this.owner());
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'The change couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
