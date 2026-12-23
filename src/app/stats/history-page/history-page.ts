import { Component, computed, inject } from '@angular/core';

import { PlayListComponent } from '../../plays/play-list';
import { playedOnFor } from '../../plays/play-times';
import { ui } from '../../plays/ui';
import { FilterBarComponent } from '../filter-bar';
import { injectFilters } from '../filter-state';
import { PAGE, filterPlays } from '../filters';
import { StatsService } from '../stats.service';
import { ViewSwitchComponent } from '../view-switch';

/** `/stats/history`: every finished play, searched and filtered. */
@Component({
  selector: 'app-history-page',
  imports: [ViewSwitchComponent, FilterBarComponent, PlayListComponent],
  template: `
    <div class="nav:max-w-[1000px]">
      <app-view-switch current="History" />
      <input #box type="search" [class]="ui.input" class="mt-3 mb-2.5 w-full" placeholder="Search games, people and notes"
        aria-label="Search games, people and notes" autocomplete="off" [value]="state.filters().q" (input)="state.set({ q: box.value })" />
      <app-filter-bar kind="history" [filters]="state.filters()" (changed)="state.set($event)" (cleared)="state.clear()" />
      @if (stats.loaded()) {
        @if (stats.history().length === 0) {
          <p [class]="empty">No plays yet. Finished plays show up here.</p>
        } @else {
          <p class="mt-3 text-[13px]" [class]="ui.muted" role="status">{{ matching().length === 1 ? '1 play' : matching().length + ' plays' }}</p>
          @if (matching().length > 0) {
            <app-play-list class="mt-2 block" [plays]="shown()" [months]="true" />
            @if (matching().length > shown().length) {
              <button type="button" [class]="ui.quiet" (click)="more()">Show more</button>
            }
          } @else {
            <div [class]="empty">
              <p>No plays match.</p>
              <button type="button" [class]="ui.quiet" (click)="state.clear()">Clear search and filters</button>
            </div>
          }
        }
      }
    </div>
  `,
})
export class HistoryPageComponent {
  protected readonly stats = inject(StatsService);
  protected readonly state = injectFilters();
  protected readonly ui = ui;
  protected readonly empty = `mt-4 rounded-[14px] border border-dashed border-gray-300 px-4 py-6 text-center text-[13px] dark:border-gray-700 ${ui.muted}`;
  protected readonly matching = computed(() =>
    filterPlays(this.stats.history(), this.state.filters(), this.stats.people(), playedOnFor(new Date()), true),
  );
  protected readonly shown = computed(() => this.matching().slice(0, this.state.filters().show));

  protected more(): void {
    this.state.set({ show: this.state.filters().show + PAGE });
  }
}
