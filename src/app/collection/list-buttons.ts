import { Component, computed, inject, input, signal } from '@angular/core';

import { CollectionService } from './collection.service';
import { GameIdentity, LISTS, ListName } from './collection.types';

/** Buttons that show which lists a game is on, and put it on or take it off. */
@Component({
  selector: 'app-list-buttons',
  template: `
    <div class="flex flex-wrap gap-2">
      @for (button of buttons(); track button.name) {
        <button
          type="button"
          [attr.aria-label]="game().name + ': ' + button.label"
          [attr.aria-pressed]="button.on"
          (click)="toggle(button.name, !button.on)"
          class="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap"
          [class]="
            button.on
              ? 'border-blue-600 bg-blue-100 font-semibold text-blue-700 dark:bg-blue-600/20 dark:text-blue-400'
              : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
          ">
          <i class="fa-solid text-xs" [class]="button.on ? 'fa-check' : 'fa-plus'" aria-hidden="true"></i>{{ button.label }}
        </button>
      }
    </div>
    @if (failed()) {
      <p role="alert" class="mt-1.5 text-[13px] text-red-700 dark:text-red-400">The change couldn't be saved. Try again.</p>
    }
  `,
})
export class ListButtonsComponent {
  private readonly collection = inject(CollectionService);
  readonly game = input.required<GameIdentity>();
  readonly lists = input<ListName[]>(LISTS.map(list => list.name));

  protected readonly failed = signal(false);
  protected readonly buttons = computed(() => {
    const on = this.collection.listsByGame().get(this.game().bggId);
    return LISTS.filter(list => this.lists().includes(list.name)).map(list => ({ ...list, on: on?.has(list.name) ?? false }));
  });

  protected async toggle(list: ListName, on: boolean): Promise<void> {
    this.failed.set(false);
    const { bggId, name, kind } = this.game();
    try {
      await this.collection.set({ bggId, name, kind }, list, on);
    } catch {
      this.failed.set(true);
    }
  }
}
