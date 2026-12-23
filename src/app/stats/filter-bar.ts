import { Component, computed, inject, input, output, signal } from '@angular/core';

import { ui } from '../plays/ui';
import { Filters, Range, activeCount } from './filters';
import { StatsService } from './stats.service';

const RANGES: { value: Range; label: string }[] = [
  { value: 'all', label: 'All time' },
  { value: 'year', label: 'This year' },
  { value: '12m', label: 'Last 12 months' },
  { value: 'custom', label: 'From – to' },
];

/** The filters of the stats screens: behind one button on phones, a row on computers. */
@Component({
  selector: 'app-filter-bar',
  template: `
    @let f = filters();
    <button type="button" [class]="ui.secondary" class="w-full nav:hidden" [attr.aria-expanded]="open()" (click)="open.set(!open())">
      <i class="fa-solid fa-filter" aria-hidden="true"></i>Filters@if (count(); as on) { · {{ on }} on }
    </button>
    <div class="flex-col gap-2.5 nav:flex nav:flex-row nav:flex-wrap nav:items-center" [class]="open() ? 'mt-2.5 flex nav:mt-0' : 'hidden'">
      <select [class]="ui.input" aria-label="Dates" (change)="changed.emit({ range: $any($event.target).value })">
        @for (range of ranges; track range.value) {
          <option [value]="range.value" [selected]="range.value === f.range">{{ range.label }}</option>
        }
      </select>
      @if (f.range === 'custom') {
        <span class="flex gap-2.5">
          <input type="date" [class]="ui.input" class="min-w-0 flex-1" aria-label="From" [value]="f.from ?? ''" [max]="f.to ?? ''"
            (change)="changed.emit({ from: $any($event.target).value || null })" />
          <input type="date" [class]="ui.input" class="min-w-0 flex-1" aria-label="To" [value]="f.to ?? ''" [min]="f.from ?? ''"
            (change)="changed.emit({ to: $any($event.target).value || null })" />
        </span>
      }
      @if (kind() !== 'dates') {
        @if (others().length > 0) {
          <select [class]="ui.input" class="nav:max-w-[180px]" aria-label="Add a person" (change)="add($any($event.target))">
            <option value="" selected>{{ f.people.length > 0 ? 'And with…' : 'With anyone' }}</option>
            @for (person of others(); track person.key) {
              <option [value]="person.key">{{ person.name }}</option>
            }
          </select>
        }
        @if (chosen().length > 0) {
          <span class="flex flex-wrap gap-2">
            @for (person of chosen(); track person.key) {
              <button type="button" [class]="ui.chip + ' ' + ui.chipOn" [attr.aria-label]="'Remove ' + person.name" (click)="remove(person.key)">
                <span class="wrap-anywhere">{{ person.name }}</span><i class="fa-solid fa-xmark" aria-hidden="true"></i>
              </button>
            }
            <button type="button" [class]="ui.chip + ' ' + (f.only ? ui.chipOn : ui.chipOff)" [attr.aria-pressed]="f.only"
              (click)="changed.emit({ only: !f.only })">Nobody else</button>
          </span>
        }
      }
      @if (kind() === 'all' || kind() === 'history') {
        <select [class]="ui.input" class="nav:max-w-[220px]" aria-label="Game" (change)="changed.emit({ game: $any($event.target).value || null })">
          <option value="" [selected]="f.game === null">Any game</option>
          @for (game of stats.games(); track game.key) {
            <option [value]="game.key" [selected]="game.key === f.game">{{ game.name }}</option>
          }
        </select>
      }
      @if (kind() === 'history') {
        <select [class]="ui.input" class="nav:max-w-[200px]" aria-label="Winner" (change)="changed.emit({ winner: $any($event.target).value || null })">
          <option value="" [selected]="f.winner === null">Any winner</option>
          <option value="me" [selected]="f.winner === 'me'">Won by me</option>
          @for (person of stats.companions(); track person.key) {
            <option [value]="person.key" [selected]="person.key === f.winner">Won by {{ person.name }}</option>
          }
          <option value="none" [selected]="f.winner === 'none'">No result recorded</option>
        </select>
      }
      @if (count() > 0) {
        <button type="button" class="min-h-11 cursor-pointer px-2 font-semibold text-blue-600 dark:text-blue-400" (click)="cleared.emit()">Clear filters</button>
      }
    </div>
  `,
})
export class FilterBarComponent {
  protected readonly stats = inject(StatsService);
  readonly filters = input.required<Filters>();
  /** `game` is for one game's page, `dates` for a friend's. */
  readonly kind = input<'all' | 'history' | 'game' | 'dates'>('all');
  readonly changed = output<Partial<Filters>>();
  readonly cleared = output<void>();
  protected readonly ui = ui;
  protected readonly ranges = RANGES;
  protected readonly open = signal(false);
  protected readonly count = computed(() => activeCount(this.filters(), this.kind() === 'history'));
  protected readonly chosen = computed(() => {
    const names = new Map(this.stats.companions().map(p => [p.key, p.name]));
    return this.filters().people.map(key => ({ key, name: names.get(key) ?? 'Someone' }));
  });
  protected readonly others = computed(() => this.stats.companions().filter(p => !this.filters().people.includes(p.key)));

  protected add(select: HTMLSelectElement): void {
    if (select.value) this.changed.emit({ people: [...this.filters().people, select.value] });
    select.value = '';
  }

  protected remove(key: string): void {
    const people = this.filters().people.filter(k => k !== key);
    this.changed.emit({ people, only: this.filters().only && people.length > 0 });
  }
}
