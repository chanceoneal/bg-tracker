import { Component, computed, inject, input, output, signal } from '@angular/core';

import { FriendsService } from '../friends/friends.service';
import { GuestsService, MAX_NAME } from '../plays/guests.service';
import { ui } from '../plays/ui';
import { Who } from './nights.service';

export const sameWho = (a: Who, b: Who) => (a.userId || b.userId ? a.userId === b.userId : a.name.toLowerCase() === b.name.toLowerCase());

/** Friends and guests to add to a night, and a box for a new guest's name. */
@Component({
  selector: 'app-people-chooser',
  template: `
    @if (choices().length > 0) {
      <div class="flex flex-wrap gap-2" role="group" aria-label="Friends and guests">
        @for (who of choices(); track who.userId ?? who.name) {
          <button type="button" [class]="ui.chip + ' ' + ui.chipOff" [attr.aria-label]="'Add ' + who.name" (click)="add.emit(who)">
            <i class="fa-solid text-xs" [class]="who.userId ? 'fa-user-group' : 'fa-plus'" aria-hidden="true"></i>{{ who.name }}
          </button>
        }
      </div>
    }
    <form class="mt-2 flex gap-2" (submit)="$event.preventDefault(); addNamed()">
      <input #name [class]="ui.input" class="min-w-0 flex-1" placeholder="Guest’s name" aria-label="Guest’s name" autocomplete="off"
        [maxLength]="maxName" [value]="draft()" (input)="draft.set(name.value)" />
      <button type="submit" [class]="ui.secondary" [disabled]="!draft().trim()">Add</button>
    </form>
  `,
})
export class PeopleChooserComponent {
  private readonly friends = inject(FriendsService);
  private readonly guests = inject(GuestsService);
  readonly chosen = input.required<Who[]>();
  readonly add = output<Who>();
  protected readonly ui = ui;
  protected readonly maxName = MAX_NAME;
  protected readonly draft = signal('');
  private readonly known = computed<Who[]>(() => [
    ...this.friends.friends().map(f => ({ userId: f.friendId, name: f.friendName })),
    ...this.guests.all().filter(g => !g.linkedUserId).map(g => ({ userId: null, name: g.name })),
  ]);
  protected readonly choices = computed(() => this.known().filter(who => !this.chosen().some(c => sameWho(c, who))));

  protected addNamed(): void {
    const name = this.draft().trim();
    if (!name) return;
    this.draft.set('');
    // A friend's name typed out is that friend, not a guest.
    const friend = this.friends.friends().find(f => f.friendName.toLowerCase() === name.toLowerCase());
    this.add.emit(friend ? { userId: friend.friendId, name: friend.friendName } : { userId: null, name });
  }
}
