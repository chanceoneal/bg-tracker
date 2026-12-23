import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { ui } from '../plays/ui';
import { Filters, forStats, toParams } from './filters';
import { Period } from './stats';

/** Plays per month or year, as columns that open History at that time. */
@Component({
  selector: 'app-time-bars',
  imports: [RouterLink],
  template: `
    <ol [class]="ui.card" class="flex px-2 pt-3 pb-2">
      @for (column of columns(); track column.key) {
        <li class="min-w-0 flex-1">
          @if (column.plays > 0) {
            <a routerLink="/stats/history" [queryParams]="column.params" [attr.aria-label]="column.label" [title]="column.label"
              class="group flex h-36 flex-col items-center justify-end border-b border-gray-300 dark:border-gray-600">
              <span class="text-[11px] tabular-nums">{{ column.plays }}</span>
              <span class="mt-0.5 w-[calc(100%-2px)] max-w-6 rounded-t-[4px] bg-blue-600 group-hover:bg-blue-700 dark:bg-blue-500 dark:group-hover:bg-blue-400"
                [style.height.%]="column.share * 82"></span>
            </a>
          } @else {
            <span class="block h-36 border-b border-gray-300 dark:border-gray-600"><span class="sr-only">{{ column.label }}</span></span>
          }
          <span aria-hidden="true" class="mt-1 block text-center text-[11px] leading-tight" [class]="ui.muted">
            {{ column.tick }}<span class="block h-3.5 overflow-visible whitespace-nowrap">{{ column.year }}</span>
          </span>
        </li>
      }
    </ol>
  `,
})
export class TimeBarsComponent {
  readonly periods = input.required<Period[]>();
  readonly filters = input.required<Filters>();
  protected readonly ui = ui;
  protected readonly columns = computed(() => {
    const periods = this.periods();
    const most = Math.max(...periods.map(p => p.plays), 1);
    const narrow = periods.length > 12;
    return periods.map(({ key, plays }, i) => {
      const [year, month] = key.split('-').map(Number);
      const date = new Date(year, (month || 1) - 1, 1);
      const name = month ? date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : key;
      const last = new Date(year, month || 12, 0).getDate();
      const days = month ? { from: `${key}-01`, to: `${key}-${last}` } : { from: `${key}-01-01`, to: `${key}-12-31` };
      return {
        key,
        plays,
        share: plays / most,
        label: `${name}, ${plays} ${plays === 1 ? 'play' : 'plays'}`,
        tick: month ? date.toLocaleDateString(undefined, { month: narrow ? 'narrow' : 'short' }) : key,
        // Under the first month of each year.
        year: month && (i === 0 || month === 1) ? key.slice(0, 4) : '',
        params: toParams({ ...forStats(this.filters()), range: 'custom', ...clamp(days, this.filters()) }),
      };
    });
  });
}

/** Keeps a chosen date range's own ends inside its first and last month. */
function clamp(days: { from: string; to: string }, { range, from, to }: Filters): { from: string; to: string } {
  if (range !== 'custom') return days;
  return { from: from && from > days.from ? from : days.from, to: to && to < days.to ? to : days.to };
}
