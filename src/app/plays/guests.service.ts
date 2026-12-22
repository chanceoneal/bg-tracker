import { Injectable, computed, inject } from '@angular/core';

import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { SyncStore } from '../sync/sync-store';
import { Guest, Play } from './play.types';

export const MAX_NAME = 50;

/** Names the user plays with who have no account. Old plays keep the name a guest had then. */
@Injectable({ providedIn: 'root' })
export class GuestsService {
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);

  private readonly data = liveSignal<{ guests: Guest[]; plays: Play[] }>(
    async db => ({ guests: await db.guests.toArray(), plays: await db.plays.toArray() }),
    { guests: [], plays: [] },
  );

  /** How many plays each guest is in. */
  readonly usage = computed<ReadonlyMap<string, number>>(() => {
    const counts = new Map<string, number>();
    for (const play of this.data().plays) {
      for (const player of play.players) if (player.guestId) counts.set(player.guestId, (counts.get(player.guestId) ?? 0) + 1);
    }
    return counts;
  });

  /** Most recently played with first, then by name. */
  readonly all = computed<Guest[]>(() => {
    const last = new Map<string, string>();
    for (const play of this.data().plays) {
      const at = play.createdAt ?? play.updatedAt;
      for (const player of play.players) {
        if (player.guestId && at > (last.get(player.guestId) ?? '')) last.set(player.guestId, at);
      }
    }
    return [...this.data().guests].sort(
      (a, b) => (last.get(b.id) ?? '').localeCompare(last.get(a.id) ?? '') || a.name.localeCompare(b.name),
    );
  });

  /** Guest ID to the friend it is linked to. */
  readonly linked = computed<ReadonlyMap<string, string>>(
    () => new Map(this.data().guests.flatMap(g => (g.linkedUserId ? [[g.id, g.linkedUserId] as const] : []))),
  );

  /** Says which friend a guest is, so plays with the guest reach them; null undoes it. */
  async link(id: string, friendId: string | null): Promise<void> {
    const guest = await this.dbs.current().guests.get(id);
    if (!guest) throw new Error(`Guest ${id} not found`);
    await this.store.upsert('guests', { ...guest, linkedUserId: friendId });
  }

  /** Adds a guest, or returns the one with that name already. */
  async add(name: string): Promise<Guest> {
    const clean = checkName(name);
    const db = this.dbs.current();
    const existing = (await db.guests.toArray()).find(g => !g.linkedUserId && g.name.toLowerCase() === clean.toLowerCase());
    if (existing) return existing;
    const now = new Date().toISOString();
    const guest: Guest = { id: crypto.randomUUID(), name: clean, linkedUserId: null, createdAt: now, updatedAt: now };
    await this.store.upsert('guests', guest);
    return guest;
  }

  async rename(id: string, name: string): Promise<void> {
    const guest = await this.dbs.current().guests.get(id);
    if (!guest) throw new Error(`Guest ${id} not found`);
    await this.store.upsert('guests', { ...guest, name: checkName(name) });
  }

  /** Refuses a guest any play uses. */
  async remove(id: string): Promise<void> {
    const db = this.dbs.current();
    const used = (await db.plays.toArray()).some(play => play.players.some(p => p.guestId === id));
    if (used) throw new Error('This guest is in a play, so they can’t be removed.');
    await this.store.remove('guests', id);
  }
}

function checkName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new Error('A name is required.');
  if (clean.length > MAX_NAME) throw new Error(`A name can be at most ${MAX_NAME} characters.`);
  return clean;
}
