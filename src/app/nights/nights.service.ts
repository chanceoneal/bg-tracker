import { DestroyRef, Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';

import { GameIdentity } from '../collection/collection.types';
import { FriendsService } from '../friends/friends.service';
import { AuthService } from '../services/auth.service';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { SyncEngine } from '../sync/sync-engine';
import { Change, SyncStore } from '../sync/sync-store';
import { nightGameId, nightPersonId } from './night-id';
import { openNights, sharers } from './night-rules';
import { GameNight, Night, NightGame, NightPerson } from './night.types';

export type Who = { userId: string | null; name: string };

export const MAX_PEOPLE = 20;
const MAX_GAMES = 100;
const MINUTE_MS = 60_000;
/** How often an open night's screen asks what others changed. */
const REFRESH_MS = 15_000;

/** Game nights, which everyone there can change. Every change is a small record of its own, so people changing different things don't undo each other. */
@Injectable({ providedIn: 'root' })
export class NightsService {
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);
  private readonly engine = inject(SyncEngine);
  private readonly friends = inject(FriendsService);
  private readonly injector = inject(Injector);
  private started = false;

  private readonly data = liveSignal<{ nights: GameNight[]; people: NightPerson[]; games: NightGame[] } | undefined>(
    async db => ({ nights: await db.game_nights.toArray(), people: await db.night_people.toArray(), games: await db.night_games.toArray() }),
    undefined,
  );
  /** Moves on once a minute, so a night runs out while the app is open. */
  private readonly now = signal(Date.now());

  /** Open nights the user is at, newest first. `undefined` while loading. */
  readonly open = computed<Night[] | undefined>(() => {
    const data = this.data();
    const me = this.auth.user()?.id;
    // A record newer than the minute's time still counts as now.
    return data && me ? openNights(data.nights, data.people, data.games, me, this.now()) : undefined;
  });
  readonly current = computed<Night | null>(() => this.open()?.[0] ?? null);
  /** Accounts whose lists and ratings the user may see: friends, and people at an open night who show theirs. */
  readonly shown = computed<ReadonlySet<string>>(
    () => new Set([...this.friends.friends().map(f => f.friendId), ...sharers(this.open() ?? [], this.auth.user()?.id ?? '')]),
  );

  /** Call once at app start: ends nights on time and forgets lists that are no longer shown, also offline. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const tick = () => this.now.set(Date.now());
    const timer = setInterval(tick, MINUTE_MS);
    document.addEventListener('visibilitychange', tick);
    this.injector.get(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    });
    effect(
      () => {
        const db = this.dbs.db();
        if (!db || this.open() === undefined || this.friends.links() === undefined) return;
        this.shown();
        untracked(() => void this.engine.forgetOthers(db).catch(err => console.error('Forgetting lists failed', err)));
      },
      { injector: this.injector },
    );
  }

  /** Keeps nights fresh while the calling screen is open and visible. Call in an injection context. */
  watch(): void {
    const refresh = () => {
      if (document.visibilityState === 'visible') void this.engine.refreshNights().catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** People there who aren't the user's friends, and so are only shown their lists if the user agrees. */
  strangers(night: Night): NightPerson[] {
    const known = new Set([this.auth.user()?.id, ...this.friends.friends().map(f => f.friendId)]);
    return night.people.filter(p => p.userId !== null && !known.has(p.userId));
  }

  me(night: Night): NightPerson | undefined {
    return night.people.find(p => p.userId === this.auth.user()?.id);
  }

  /** Starts a night with the user and `others`. Returns its ID. */
  async begin(hostUserId: string | null, others: Who[]): Promise<string> {
    const user = this.auth.user()!;
    const now = new Date().toISOString();
    const night: GameNight = {
      id: crypto.randomUUID(), hostUserId, startedAt: now, endedAt: null, startedBy: user.id, lastActivityAt: now, plays: [], createdAt: now, updatedAt: now,
    };
    // The user first: the server takes changes only from people at the night.
    const people = await Promise.all([{ userId: user.id, name: user.username }, ...others].map(who => this.person(night.id, who)));
    await this.store.apply([
      { op: 'upsert', table: 'game_nights', record: night },
      ...[...new Map(people.map(p => [p.id, p])).values()].slice(0, MAX_PEOPLE).map((record): Change => ({ op: 'upsert', table: 'night_people', record })),
    ]);
    return night.id;
  }

  async addPerson(night: Night, who: Who): Promise<void> {
    if (night.people.length >= MAX_PEOPLE) throw new Error(`A game night can have at most ${MAX_PEOPLE} people.`);
    const person = await this.person(night.id, who);
    if (night.people.some(p => p.id === person.id)) return;
    await this.store.upsert('night_people', person);
  }

  /** Takes someone off the list; a host who goes stops being the host. */
  async removePerson(night: Night, person: NightPerson): Promise<void> {
    const changes: Change[] = [];
    if (person.userId !== null && night.hostUserId === person.userId) changes.push(await this.nightChange(night.id, { hostUserId: null }));
    changes.push({ op: 'remove', table: 'night_people', id: person.id });
    await this.store.apply(changes);
  }

  leave(night: Night): Promise<void> {
    const me = this.me(night);
    return me ? this.removePerson(night, me) : Promise.resolve();
  }

  async setHost(night: Night, hostUserId: string | null): Promise<void> {
    await this.store.apply([await this.nightChange(night.id, { hostUserId })]);
  }

  async end(night: Night): Promise<void> {
    await this.store.apply([await this.nightChange(night.id, { endedAt: new Date().toISOString() })]);
  }

  /** The user's answer to showing their lists to everyone at the night. */
  async showLists(night: Night, sharesLists: boolean): Promise<void> {
    const me = this.me(night);
    if (me) await this.store.upsert('night_people', { ...me, sharesLists });
  }

  /** Adds games someone brought, those not there yet. */
  async bring(night: Night, games: GameIdentity[], ownerId: string | null): Promise<void> {
    const there = new Set(night.games.map(g => g.bggId));
    const added = games.filter(g => !there.has(g.bggId));
    if (night.games.length + added.length > MAX_GAMES) throw new Error(`People can bring at most ${MAX_GAMES} games.`);
    const now = new Date().toISOString();
    const records = await Promise.all(
      added.map(async ({ bggId, name, kind }): Promise<NightGame> => ({
        id: await nightGameId(night.id, bggId), nightId: night.id, bggId, name, kind, ownerId, createdAt: now, updatedAt: now,
      })),
    );
    await this.store.apply(records.map((record): Change => ({ op: 'upsert', table: 'night_games', record })));
  }

  async unbring(games: NightGame[]): Promise<void> {
    await this.store.apply(games.map((game): Change => ({ op: 'remove', table: 'night_games', id: game.id })));
  }

  private async nightChange(id: string, change: Partial<GameNight>): Promise<Change> {
    const night = await this.dbs.current().game_nights.get(id);
    if (!night) throw new Error(`Game night ${id} not found`);
    return { op: 'upsert', table: 'game_nights', record: { ...night, ...change } };
  }

  private async person(nightId: string, { userId, name }: Who): Promise<NightPerson> {
    const now = new Date().toISOString();
    return { id: await nightPersonId(nightId, { userId, name }), nightId, userId, name: name.trim(), sharesLists: null, createdAt: now, updatedAt: now };
  }
}
