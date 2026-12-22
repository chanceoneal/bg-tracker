import { Injectable, computed, inject } from '@angular/core';

import { uuidV5 } from '../collection/entry-id';
import { AuthService } from '../services/auth.service';
import { liveSignal } from '../sync/live-signal';
import { SyncStore } from '../sync/sync-store';
import { PlayMark } from './play.types';

/** Never change this: the same mark made again would become a second record. */
const NAMESPACE = '5d0c6f4b-93a1-4c5e-8a57-2f6f0f1f7b39';

/** What the user has decided about plays: shared ones to hide, and pairs that aren't duplicates. */
@Injectable({ providedIn: 'root' })
export class PlayMarksService {
  private readonly auth = inject(AuthService);
  private readonly store = inject(SyncStore);

  /** `undefined` while loading. */
  readonly marks = liveSignal<PlayMark[] | undefined>(db => db.play_marks.toArray(), undefined);
  readonly hidden = computed<ReadonlySet<string>>(
    () => new Set((this.marks() ?? []).filter(m => m.kind === 'hidden').map(m => m.playId)),
  );
  readonly notDuplicates = computed<ReadonlySet<string>>(
    () => new Set((this.marks() ?? []).filter(m => m.kind === 'not_duplicate').map(m => pairKey(m.playId, m.otherPlayId!))),
  );

  /** Leaves a shared play out of the user's history. */
  hide(playId: string): Promise<void> {
    return this.add('hidden', playId, null);
  }

  async show(playId: string): Promise<void> {
    await this.store.remove('play_marks', await this.idFor('hidden', playId));
  }

  /** Stops offering these two plays as one. */
  keepBoth(a: string, b: string): Promise<void> {
    const [playId, otherPlayId] = [a, b].sort();
    return this.add('not_duplicate', playId, otherPlayId);
  }

  private async add(kind: PlayMark['kind'], playId: string, otherPlayId: string | null): Promise<void> {
    const id = await this.idFor(kind, otherPlayId ? pairKey(playId, otherPlayId) : playId);
    await this.store.upsert('play_marks', { id, kind, playId, otherPlayId, createdAt: new Date().toISOString() });
  }

  /** The same on every device, so two devices making the same mark make one record. */
  private idFor(kind: PlayMark['kind'], plays: string): Promise<string> {
    return uuidV5(NAMESPACE, `${this.auth.user()!.id}:${kind}:${plays}`);
  }
}

/** The same for either order of the two plays. */
export const pairKey = (a: string, b: string) => [a, b].sort().join(':');
