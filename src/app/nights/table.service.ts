import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';

import { FriendsService } from '../friends/friends.service';
import { PlaysService } from '../plays/plays.service';
import { AuthService } from '../services/auth.service';
import { liveSignal } from '../sync/live-signal';
import { NightsService } from './nights.service';
import { Table, tonight } from './picker';

/** The night in the address and everything the picker works from. Provided by each night screen, so its queries end with it. */
@Injectable()
export class TableService {
  private readonly auth = inject(AuthService);
  private readonly nights = inject(NightsService);
  private readonly friends = inject(FriendsService);
  private readonly plays = inject(PlaysService);

  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map(params => params.get('id') ?? '')), { initialValue: '' });
  private readonly data = liveSignal(async db => {
    const [mine, theirs, brought, myRatings, theirRatings] = await Promise.all([
      db.collection_entries.toArray(),
      db.friend_entries.toArray(),
      db.night_games.toArray(),
      db.ratings.toArray(),
      db.friend_ratings.toArray(),
    ]);
    const games = await db.games.bulkGet([...new Set([...mine, ...theirs, ...brought].map(entry => entry.bggId))]);
    return { mine, theirs, myRatings, theirRatings, games: new Map(games.flatMap(game => (game ? [[game.bggId, game] as const] : []))) };
  }, null);

  /** `undefined` while loading, `null` once it is over or the user isn't there. */
  readonly night = computed(() => {
    const open = this.nights.open();
    return open === undefined || this.friends.links() === undefined ? undefined : (open.find(n => n.id === this.id()) ?? null);
  });
  readonly table = computed<Table | null>(() => {
    const [night, data, me] = [this.night(), this.data(), this.auth.user()?.id];
    return night && data && me ? { night, me, shown: this.nights.shown(), history: this.plays.history(), ...data } : null;
  });
  readonly games = computed(() => {
    const table = this.table();
    return table && tonight(table);
  });
}
