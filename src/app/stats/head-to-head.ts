import { Component, computed, inject, input } from '@angular/core';

import { playedOnFor } from '../plays/play-times';
import { ui } from '../plays/ui';
import { FilterBarComponent } from './filter-bar';
import { injectFilters } from './filter-state';
import { NO_FILTERS, filterPlays } from './filters';
import { headToHead } from './stats';
import { countOf } from './stats-text';
import { StatsService } from './stats.service';

/** The user against one friend: who won, who finished higher, and co-op together. */
@Component({
  selector: 'app-head-to-head',
  imports: [FilterBarComponent],
  template: `
    @if (ever()) {
      <h2 [class]="ui.heading">Head-to-head</h2>
      <app-filter-bar kind="dates" [filters]="filters()" (changed)="state.set($event)" (cleared)="state.clear()" />
      <dl class="mt-2.5" [class]="ui.card">
        @for (line of lines(); track line.label) {
          <div class="border-b border-gray-200 px-3.5 py-2.5 last:border-b-0 dark:border-gray-700">
            <dt class="text-[13px]" [class]="ui.muted">{{ line.label }}</dt>
            <dd class="font-semibold wrap-anywhere">{{ line.text }}</dd>
            @if (line.note) {
              <dd class="text-[13px]" [class]="ui.muted">{{ line.note }}</dd>
            }
          </div>
        } @empty {
          <div class="px-3.5 py-4 text-center text-[13px]" [class]="ui.muted">No results to compare{{ filters().range === 'all' ? ' yet' : ' in this time' }}.</div>
        }
      </dl>
    }
  `,
})
export class HeadToHeadComponent {
  private readonly stats = inject(StatsService);
  protected readonly state = injectFilters();
  protected readonly ui = ui;
  readonly friendId = input.required<string>();
  readonly name = input.required<string>();
  /** Only dates apply here. */
  protected readonly filters = computed(() => {
    const { range, from, to } = this.state.filters();
    return { ...NO_FILTERS, range, from, to };
  });
  private readonly key = computed(() => `u${this.friendId()}`);
  protected readonly ever = computed(() => headToHead(this.stats.counted(), this.key(), this.stats.people()).plays > 0);
  private readonly record = computed(() => {
    const plays = filterPlays(this.stats.counted(), this.filters(), this.stats.people(), playedOnFor(new Date()));
    return headToHead(plays, this.key(), this.stats.people());
  });
  protected readonly lines = computed(() => {
    const { wins, higher, coop } = this.record();
    const name = this.name();
    const from = (count: number) => `From ${countOf(count, 'play')}`;
    return [
      ...(wins.of > 0 ? [{
        label: 'Wins',
        text: `You won ${wins.me}, ${name} won ${wins.them}${wins.others > 0 ? `, others won ${wins.others}` : ''}`,
        note: `${from(wins.of)} against each other${wins.both > 0 ? `, ${wins.both} won by you both` : ''}`,
      }] : []),
      ...(higher.of > 0 ? [{
        label: 'Finished higher',
        text: `You ${higher.me}, ${name} ${higher.them}${higher.level > 0 ? `, level ${higher.level}` : ''}`,
        note: `${from(higher.of)} with both your scores`,
      }] : []),
      ...(coop.of > 0 ? [{ label: 'Co-op together', text: `Won ${coop.won} of ${coop.of}`, note: '' }] : []),
    ];
  });
}
