import { Component, inject, signal } from '@angular/core';

import { GuestsService, MAX_NAME } from '../guests.service';
import { Guest } from '../play.types';
import { ui } from '../ui';

/** `/guests`: the people you play with who have no account. Old plays keep the name a guest had then. */
@Component({
  selector: 'app-guests-page',
  template: `
    <div [class]="ui.narrow">
      @if (guests.all().length > 0) {
        <ul [class]="ui.card">
          @for (guest of guests.all(); track guest.id) {
            <li [class]="ui.row">
              <input [class]="ui.input" class="min-w-0 flex-1" [value]="guest.name" [maxLength]="maxName"
                [attr.aria-label]="'Name of ' + guest.name" (change)="rename(guest, $event)" />
              <span class="flex-none text-[13px]" [class]="ui.muted">{{ count(guest) }}</span>
              @if (count(guest) === 'No plays') {
                <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center text-red-600 dark:text-red-400"
                  [attr.aria-label]="'Remove ' + guest.name" (click)="remove(guest)">
                  <i class="fa-solid fa-trash" aria-hidden="true"></i>
                </button>
              }
            </li>
          }
        </ul>
        <p class="mt-2 text-[13px]" [class]="ui.muted">A new name shows on plays you log or edit from now on.</p>
      } @else {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          No guests yet. People you add to a play show up here.
        </p>
      }
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class GuestsPageComponent {
  protected readonly guests = inject(GuestsService);
  protected readonly ui = ui;
  protected readonly maxName = MAX_NAME;
  protected readonly error = signal('');

  protected count(guest: Guest): string {
    const n = this.guests.usage().get(guest.id) ?? 0;
    return n === 0 ? 'No plays' : n === 1 ? '1 play' : `${n} plays`;
  }

  protected async rename(guest: Guest, event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    this.error.set('');
    try {
      await this.guests.rename(guest.id, field.value);
    } catch (err) {
      field.value = guest.name;
      this.error.set(err instanceof Error ? err.message : 'The name couldn’t be saved.');
    }
  }

  protected async remove(guest: Guest): Promise<void> {
    this.error.set('');
    try {
      await this.guests.remove(guest.id);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'The guest couldn’t be removed.');
    }
  }
}
