import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';

import { FriendsService } from '../../friends/friends.service';
import { accountOf } from '../../plays/duplicates';
import { GuestsService } from '../../plays/guests.service';
import { PlaysService } from '../../plays/plays.service';
import { ui } from '../../plays/ui';
import { AuthService } from '../../services/auth.service';
import { nightTitle } from '../night-text';
import { MAX_PEOPLE, NightsService, Who } from '../nights.service';
import { PeopleChooserComponent, sameWho } from '../people-chooser';

/** `/night/new`: whose house it is and who's there. Starts from the people of the last play. */
@Component({
  selector: 'app-night-start',
  imports: [PeopleChooserComponent],
  template: `
    <div [class]="ui.narrow">
      <h2 [class]="ui.heading">Who’s here</h2>
      <div class="flex flex-wrap gap-2">
        <span [class]="ui.chip + ' ' + ui.chipOn" class="cursor-default!">You</span>
        @for (who of people(); track who.userId ?? who.name) {
          <button type="button" [class]="ui.chip + ' ' + ui.chipOn" [attr.aria-label]="'Remove ' + who.name" (click)="remove(who)">
            {{ who.name }}@if (!who.userId) {<span class="font-normal opacity-80">guest</span>}<i class="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
          </button>
        }
      </div>
      <h3 class="mt-4 mb-2 text-[13px]" [class]="ui.muted">Add people</h3>
      <app-people-chooser [chosen]="people()" (add)="add($event)" />

      <h2 [class]="ui.heading">Host</h2>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Host">
        @for (option of hosts(); track option.userId) {
          <button type="button" [class]="ui.chip + ' ' + (option.userId === host() ? ui.chipOn : ui.chipOff)"
            [attr.aria-pressed]="option.userId === host()" (click)="chosenHost.set(option.userId)">{{ option.name }}</button>
        }
      </div>
      <p class="mt-2 text-[13px]" [class]="ui.muted">{{ host() === null ? 'You’ll choose from your own games' : 'You’ll choose from the host’s games' }}, and those people brought.</p>

      <button type="button" [class]="ui.primary" class="mt-6" [disabled]="busy()" (click)="start()">
        <i class="fa-solid fa-dice" aria-hidden="true"></i>Start game night
      </button>
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class NightStartComponent {
  private readonly nights = inject(NightsService);
  private readonly plays = inject(PlaysService);
  private readonly friends = inject(FriendsService);
  private readonly guests = inject(GuestsService);
  private readonly router = inject(Router);
  private readonly me = inject(AuthService).user()?.id ?? '';
  protected readonly ui = ui;
  protected readonly people = signal<Who[]>([]);
  protected readonly chosenHost = signal<string | null>(this.me);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly hosts = computed<{ userId: string | null; name: string }[]>(() => [
    { userId: this.me, name: 'You' },
    ...this.people().filter(p => p.userId),
    { userId: null, name: 'Host has no account' },
  ]);
  /** The user again, when the chosen host is taken off the list. */
  protected readonly host = computed(() => (this.hosts().some(h => h.userId === this.chosenHost()) ? this.chosenHost() : this.me));

  constructor() {
    const filled = effect(() => {
      if (this.plays.plays() === undefined || this.plays.allShared() === undefined || this.friends.links() === undefined) return;
      untracked(() => {
        for (const who of this.lastPeople()) this.add(who);
      });
      filled.destroy();
    });
  }

  protected add(who: Who): void {
    this.people.update(people => (people.length + 1 >= MAX_PEOPLE || people.some(p => sameWho(p, who)) ? people : [...people, who]));
  }

  protected remove(who: Who): void {
    this.people.update(people => people.filter(p => !sameWho(p, who)));
  }

  protected async start(): Promise<void> {
    const current = this.nights.current();
    if (this.busy()) return;
    if (current && !confirm(`You’re already at a game night (${nightTitle(current, this.me)}). Start another?`)) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const id = await this.nights.begin(this.host(), this.people());
      await this.router.navigate(['/night', id], { replaceUrl: true });
    } catch {
      this.error.set('The game night couldn’t be started. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  /** Who was in the last play: friends as themselves, others as guests. Former friends are left out. */
  private lastPeople(): Who[] {
    const friends = new Map(this.friends.friends().map(f => [f.friendId, f.friendName]));
    return (this.plays.history()[0]?.players ?? []).flatMap((player): Who[] => {
      const account = accountOf(player, this.me, this.guests.linked());
      if (account === this.me) return [];
      if (account === null) return [{ userId: null, name: player.name }];
      return friends.has(account) ? [{ userId: account, name: friends.get(account)! }] : [];
    });
  }
}
