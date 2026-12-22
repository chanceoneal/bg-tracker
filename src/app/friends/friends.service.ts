import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { Observable, firstValueFrom, timeout } from 'rxjs';

import { liveSignal } from '../sync/live-signal';
import { SyncEngine } from '../sync/sync-engine';
import { FriendLink } from './friends.types';

const ANSWER_MS = 30_000;

export type Invite = { token: string; expiresAt: string };

/**
 * Friends and requests. They are read from the device, so they show offline; changing them needs a
 * connection, and a sync right after brings the result.
 */
@Injectable({ providedIn: 'root' })
export class FriendsService {
  private readonly http = inject(HttpClient);
  private readonly engine = inject(SyncEngine);

  /** `undefined` while loading. */
  readonly links = liveSignal<FriendLink[] | undefined>(db => db.friend_links.toArray(), undefined);
  readonly friends = computed(() => this.withStatus('friends'));
  readonly incoming = computed(() => this.withStatus('incoming'));
  readonly outgoing = computed(() => this.withStatus('outgoing'));

  request(username: string): Promise<void> {
    return this.change(() => this.post('/api/friends/requests', { username }));
  }

  accept(link: FriendLink): Promise<void> {
    return this.change(() => this.post(`/api/friends/requests/${link.id}/accept`));
  }

  /** Turns a request down, or takes back one's own. */
  decline(link: FriendLink): Promise<void> {
    return this.change(() => this.post(`/api/friends/requests/${link.id}/decline`));
  }

  remove(link: FriendLink): Promise<void> {
    return this.change(() => this.answer(this.http.delete<void>(`/api/friends/${link.id}`)));
  }

  /** The user's invite link; `renew` ends the current one and makes another. */
  invite(renew = false): Promise<Invite> {
    return this.post<Invite>('/api/invites', { renew });
  }

  /** Who an invite is from. Works without a login. */
  async inviter(token: string): Promise<string> {
    return (await this.answer(this.http.get<{ username: string }>(`/api/invites/${encodeURIComponent(token)}`))).username;
  }

  acceptInvite(token: string): Promise<void> {
    return this.change(() => this.post(`/api/invites/${encodeURIComponent(token)}/accept`));
  }

  private withStatus(status: FriendLink['status']): FriendLink[] {
    return (this.links() ?? [])
      .filter(link => link.status === status)
      .sort((a, b) => a.friendName.localeCompare(b.friendName, undefined, { sensitivity: 'base' }));
  }

  private async change(send: () => Promise<unknown>): Promise<void> {
    await send();
    // The change is made either way; if this sync fails, the next one brings it.
    await this.engine.runNow().catch(() => {});
  }

  private post<T = void>(url: string, body: object = {}): Promise<T> {
    return this.answer(this.http.post<T>(url, body));
  }

  private answer<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(request.pipe(timeout(ANSWER_MS)));
  }
}

/** The server's reason, or that there is no connection. */
export function failureText(err: unknown): string {
  if (err instanceof HttpErrorResponse && err.status !== 0) {
    const message = (err.error as { error?: unknown } | null)?.error;
    return typeof message === 'string' ? message : 'Something went wrong. Try again.';
  }
  return 'This needs a connection. Try again when you’re online.';
}
