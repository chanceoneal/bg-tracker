import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { ui } from '../plays/ui';

export type Bar = {
  key: string;
  name: string;
  /** Beside the name, such as "4 of 6". */
  note?: string;
  /** At the end of the bar. */
  value: string;
  /** From 0 to 1, of the full width. */
  share: number;
  link: (string | number)[];
  params: Record<string, string>;
  /** The whole row in words, for a screen reader. */
  label: string;
};

/** Ranked bars, each a link. Every value is printed, so nothing depends on hovering. */
@Component({
  selector: 'app-bar-list',
  imports: [RouterLink],
  template: `
    <ol [class]="ui.card" class="py-1.5">
      @for (bar of bars(); track bar.key) {
        <li>
          <a [routerLink]="bar.link" [queryParams]="bar.params" [attr.aria-label]="bar.label"
            class="block px-3.5 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/50">
            <span class="flex items-baseline justify-between gap-3">
              <span class="min-w-0 font-semibold wrap-anywhere">{{ bar.name }}</span>
              @if (bar.note) {
                <span class="flex-none text-[13px] tabular-nums" [class]="ui.muted">{{ bar.note }}</span>
              }
            </span>
            <span class="mt-1 flex items-center gap-2 pr-10">
              <span class="h-3 rounded-r-[4px] bg-blue-600 dark:bg-blue-500" [style.width.%]="bar.share * 100" [class.min-w-0.5]="bar.share > 0"></span>
              <span class="-mr-10 flex-none text-[13px] font-semibold tabular-nums">{{ bar.value }}</span>
            </span>
          </a>
        </li>
      }
    </ol>
  `,
})
export class BarListComponent {
  readonly bars = input.required<Bar[]>();
  protected readonly ui = ui;
}
