import { Injectable, computed, inject } from '@angular/core';

import { FriendsService } from '../friends/friends.service';
import { GuestsService } from '../plays/guests.service';
import { PlaysService } from '../plays/plays.service';
import { AuthService } from '../services/auth.service';
import { ME, People, gameKey, personKey } from './filters';
import { withoutCopies } from './stats';

export type Choice = { key: string; name: string };

/** What the stats screens read: the user's history, and the people and games in it. */
@Injectable({ providedIn: 'root' })
export class StatsService {
  private readonly plays = inject(PlaysService);
  private readonly auth = inject(AuthService);
  private readonly guests = inject(GuestsService);
  private readonly friends = inject(FriendsService);

  readonly loaded = computed(() => this.plays.plays() !== undefined && this.plays.allShared() !== undefined);
  readonly people = computed<People>(() => ({ me: this.auth.user()?.id ?? '', linked: this.guests.linked() }));
  /** Every play, both copies of one logged twice included. Newest first. */
  readonly history = this.plays.history;
  /** Each play once: what every figure is worked out from. */
  readonly counted = computed(() => withoutCopies(this.history(), this.plays.duplicates()));

  /** Everyone the user has a play with, by the name they go by now. */
  readonly companions = computed<Choice[]>(() => {
    const now = new Map<string, string>([
      ...this.guests.all().map(g => [`g${g.id}`, g.name] as const),
      ...this.friends.friends().map(f => [`u${f.friendId}`, f.friendName] as const),
    ]);
    const found = new Map<string, string>();
    for (const play of this.history()) {
      for (const player of play.players) {
        const key = personKey(player, this.people());
        // Newest first, so someone without a current name goes by their latest.
        if (key !== null && key !== ME && !found.has(key)) found.set(key, now.get(key) ?? player.name);
      }
    }
    return sorted(found);
  });

  readonly games = computed<Choice[]>(() => {
    const found = new Map<string, string>();
    for (const play of this.history()) if (!found.has(gameKey(play))) found.set(gameKey(play), play.gameName);
    return sorted(found);
  });
}

const sorted = (names: Map<string, string>): Choice[] =>
  [...names].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
