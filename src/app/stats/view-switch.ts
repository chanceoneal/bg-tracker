import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Switches between Stats and History, which share their filters. */
@Component({
  selector: 'app-view-switch',
  imports: [RouterLink],
  template: `
    <nav aria-label="Stats views" class="flex gap-[3px] rounded-[10px] border border-gray-200 bg-white p-[3px] dark:border-gray-700 dark:bg-gray-800 nav:max-w-[320px]">
      @for (view of views; track view.name) {
        <a [routerLink]="view.path" queryParamsHandling="preserve" [attr.aria-current]="view.name === current() ? 'page' : null"
          class="flex min-h-11 flex-1 items-center justify-center rounded-[7px] text-[13px]"
          [class]="view.name === current() ? 'bg-blue-600 font-semibold text-white' : 'text-gray-500 dark:text-gray-400'">{{ view.name }}</a>
      }
    </nav>
  `,
})
export class ViewSwitchComponent {
  readonly current = input.required<'Stats' | 'History'>();
  protected readonly views = [{ name: 'Stats', path: '/stats' }, { name: 'History', path: '/stats/history' }];
}
