import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, map, of, timeout } from 'rxjs';

import { SheetContent } from './scoresheet';

export type FriendSheet = SheetContent & { friendName: string };

const ANSWER_MS = 10_000;

@Injectable({ providedIn: 'root' })
export class SheetOffersApi {
  private readonly http = inject(HttpClient);

  /** Friends' sheets for a game; none when they can't be read, since they are only an offer. */
  forGame(bggId: number) {
    return this.http.get<{ sheets: FriendSheet[] }>(`/api/friends/scoresheets/${bggId}`).pipe(
      timeout(ANSWER_MS),
      map(answer => answer.sheets),
      catchError(() => of<FriendSheet[]>([])),
    );
  }
}
