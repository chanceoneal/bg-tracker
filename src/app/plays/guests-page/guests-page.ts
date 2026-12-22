import { Component, inject, signal } from '@angular/core';

import { FriendsService } from '../../friends/friends.service';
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
            <li [class]="ui.row" class="flex-wrap">
              <input [class]="ui.input" class="min-w-0 flex-1" [value]="guest.name" [maxLength]="maxName"
                [attr.aria-label]="'Name of ' + guest.name" (change)="rename(guest, $event)" />
              <span class="flex-none text-[13px]" [class]="ui.muted">{{ count(guest) }}</span>
              @if (count(guest) === 'No plays') {
                <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center text-red-600 dark:text-red-400"
                  [attr.aria-label]="'Remove ' + guest.name" (click)="remove(guest)">
                  <i class="fa-solid fa-trash" aria-hidden="true"></i>
                </button>
              }
              @if (guest.linkedUserId) {
                <p class="flex w-full items-center justify-between gap-2 text-[13px]" [class]="ui.muted">
                  <span class="min-w-0 wrap-anywhere"><i class="fa-solid fa-link" aria-hidden="true"></i> This is {{ friendName(guest.linkedUserId) }}</span>
                  <button type="button" class="min-h-11 flex-none cursor-pointer px-1 font-semibold text-blue-600 dark:text-blue-400"
                    [attr.aria-label]="'Undo the link of ' + guest.name" (click)="unlink(guest)">Undo link</button>
                </p>
              } @else if (friends.friends().length > 0) {
                <select [class]="ui.input" class="w-full text-[13px]" [attr.aria-label]="guest.name + ' is a friend'" (change)="link(guest, $event)">
                  <option value="">This is a friend…</option>
                  @for (friend of friends.friends(); track friend.id) {
                    <option [value]="friend.friendId">{{ friend.friendName }}</option>
                  }
                </select>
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
  protected readonly friends = inject(FriendsService);
  protected readonly ui = ui;
  protected readonly maxName = MAX_NAME;
  protected readonly error = signal('');

  protected friendName(friendId: string): string {
    return this.friends.friends().find(link => link.friendId === friendId)?.friendName ?? 'someone you’re no longer friends with';
  }

  protected async link(guest: Guest, event: Event): Promise<void> {
    const field = event.target as HTMLSelectElement;
    const friendId = field.value;
    if (!friendId) return;
    const plays = this.count(guest);
    const effect = plays === 'No plays' ? 'Later plays with this guest will reach them.' : `${plays} with ${guest.name} will be added to their history.`;
    if (!confirm(`Is ${guest.name} ${this.friendName(friendId)}? ${effect}`)) {
      field.value = '';
      return;
    }
    await this.setLink(guest, friendId);
  }

  protected async unlink(guest: Guest): Promise<void> {
    const name = this.friendName(guest.linkedUserId!);
    if (confirm(`Undo this link? Plays with ${guest.name} will leave the history of ${name}.`)) await this.setLink(guest, null);
  }

  private async setLink(guest: Guest, friendId: string | null): Promise<void> {
    this.error.set('');
    try {
      await this.guests.link(guest.id, friendId);
    } catch {
      this.error.set('The link couldn’t be saved. Try again.');
    }
  }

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
