import { Component, computed, inject, input, signal } from '@angular/core';

import { FriendsService } from '../../friends/friends.service';
import { AuthService } from '../../services/auth.service';
import { GuestsService, MAX_NAME } from '../guests.service';
import { Play, PlayPlayer } from '../play.types';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

/** Someone to add: a friend has a `userId`, a guest a `guestId`. */
type Person = { userId: string | null; guestId: string | null; name: string };

const compareRanks = (a: number, b: number) => (a === b ? 0 : a - b);

/** The players of a play: remove with one tap, add a friend, a guest or a new name, and rename on this play. */
@Component({
  selector: 'app-players-editor',
  template: `
    <ul [class]="ui.card">
      @for (player of play().players; track player.id) {
        <li [class]="ui.row">
          <span class="grid size-9 flex-none place-items-center rounded-full bg-blue-100 font-bold text-blue-700 dark:bg-blue-600/20 dark:text-blue-400" aria-hidden="true">
            {{ initial(player.name) }}
          </span>
          @if (renamable()) {
            <input [class]="ui.input" class="min-w-0 flex-1" [value]="player.name" [maxLength]="maxName"
              [attr.aria-label]="'Name of ' + player.name" (change)="rename(player, $event)" />
          } @else {
            <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{{ player.name }}@if (player.isMe) {<span [class]="ui.muted" class="font-normal"> · you</span>}</span>
          }
          @if (play().players.length > 1) {
            <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center text-gray-500 dark:text-gray-400"
              [attr.aria-label]="'Remove ' + player.name" (click)="remove(player)">
              <i class="fa-solid fa-xmark" aria-hidden="true"></i>
            </button>
          }
        </li>
      }
      <li>
        @if (adding()) {
          <div class="flex flex-col gap-2 p-3.5">
            <form class="flex gap-2" (submit)="$event.preventDefault(); addNew()">
              <input #name [class]="ui.input" class="min-w-0 flex-1" placeholder="Name" [maxLength]="maxName" autocomplete="off"
                aria-label="New player's name" [value]="draft()" (input)="draft.set(name.value)" />
              <button type="submit" [class]="ui.secondary" [disabled]="!draft().trim()">Add</button>
            </form>
            @if (!hasMe()) {
              <button type="button" [class]="ui.chip + ' ' + ui.chipOff" (click)="addMe()">Add me</button>
            }
            @if (choices().length > 0) {
              <div class="flex flex-wrap gap-2" role="group" aria-label="Friends and guests">
                @for (person of choices(); track person.userId ?? person.guestId) {
                  <button type="button" [class]="ui.chip + ' ' + ui.chipOff" (click)="addPerson(person)">
                    <i class="fa-solid text-xs" [class]="person.userId ? 'fa-user-group' : 'fa-plus'" aria-hidden="true"></i>{{ person.name }}@if (person.userId) {<span class="sr-only">, friend</span>}
                  </button>
                }
              </div>
            }
            <button type="button" [class]="ui.quiet" (click)="adding.set(false)">Done adding</button>
          </div>
        } @else {
          <button type="button" class="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 font-semibold text-blue-600 dark:text-blue-400"
            (click)="adding.set(true)">
            <i class="fa-solid fa-plus" aria-hidden="true"></i>Add a player
          </button>
        }
      </li>
    </ul>
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class PlayersEditorComponent {
  private readonly plays = inject(PlaysService);
  private readonly guests = inject(GuestsService);
  private readonly auth = inject(AuthService);
  private readonly friends = inject(FriendsService);
  readonly play = input.required<Play>();
  /** Shows name fields, for editing a saved play. */
  readonly renamable = input(false);
  protected readonly ui = ui;
  protected readonly maxName = MAX_NAME;
  protected readonly adding = signal(false);
  protected readonly draft = signal('');
  protected readonly error = signal('');

  protected readonly hasMe = computed(() => this.play().players.some(p => p.isMe));
  /** Friends and guests not in the play yet, most recently played with first. Typing narrows them. */
  protected readonly choices = computed<Person[]>(() => {
    const players = this.play().players;
    const inPlay = new Set(players.flatMap(p => [p.guestId, p.userId]));
    const recency = new Map<string, number>();
    this.plays.history().forEach((play, i) => {
      for (const { guestId, userId } of play.players) {
        const key = userId ?? guestId;
        if (key && !recency.has(key)) recency.set(key, i);
      }
    });
    const rank = (person: Person) => recency.get((person.userId ?? person.guestId)!) ?? Infinity;
    const draft = this.draft().trim().toLowerCase();
    const people: Person[] = [
      ...this.friends.friends().map(f => ({ userId: f.friendId, guestId: null, name: f.friendName })),
      // A guest who turned out to be a friend is added as the friend.
      ...this.guests.all().filter(g => !g.linkedUserId).map(g => ({ userId: null, guestId: g.id, name: g.name })),
    ];
    return people
      .filter(p => !inPlay.has(p.userId ?? p.guestId) && p.name.toLowerCase().includes(draft))
      .sort((a, b) => (draft ? Number(!a.userId) - Number(!b.userId) : 0) || compareRanks(rank(a), rank(b)) || a.name.localeCompare(b.name));
  });

  protected initial(name: string): string {
    return name.trim().charAt(0).toUpperCase() || '?';
  }

  protected remove(player: PlayPlayer): Promise<void> {
    return this.change(play =>
      play.players.length > 1 ? { ...play, players: play.players.filter(p => p.id !== player.id) } : play,
    );
  }

  protected rename(player: PlayPlayer, event: Event): Promise<void> {
    const name = (event.target as HTMLInputElement).value.trim();
    if (!name) {
      (event.target as HTMLInputElement).value = player.name;
      return Promise.resolve();
    }
    return this.change(play => ({ ...play, players: play.players.map(p => (p.id === player.id ? { ...p, name } : p)) }));
  }

  protected async addNew(): Promise<void> {
    this.error.set('');
    const typed = this.draft().trim().toLowerCase();
    const friend = this.friends.friends().find(f => f.friendName.toLowerCase() === typed);
    if (friend) return this.addPerson({ userId: friend.friendId, guestId: null, name: friend.friendName });
    try {
      const guest = await this.guests.add(this.draft());
      await this.addPerson({ userId: null, guestId: guest.id, name: guest.name });
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'The player couldn’t be added.');
    }
  }

  protected addPerson(person: Person): Promise<void> {
    this.draft.set('');
    return this.add({ ...person, isMe: false });
  }

  protected addMe(): Promise<void> {
    return this.add({ userId: null, guestId: null, isMe: true, name: this.auth.user()?.username ?? 'Me' });
  }

  private add(who: Person & { isMe: boolean }): Promise<void> {
    return this.change(play => {
      const already = play.players.some(p => who.isMe ? p.isMe : who.userId ? p.userId === who.userId : p.guestId === who.guestId);
      if (already || play.players.length >= 20) return play;
      const team = play.scoring === 'teams' ? 'Team 1' : null;
      return { ...play, players: [...play.players, { id: crypto.randomUUID(), ...who, score: null, team, won: false }] };
    });
  }

  private async change(fn: (play: Play) => Play): Promise<void> {
    this.error.set('');
    try {
      await this.plays.update(this.play().id, fn);
    } catch {
      this.error.set('The change couldn’t be saved. Try again.');
    }
  }
}
