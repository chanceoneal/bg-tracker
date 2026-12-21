import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

import { Game } from './game.types';

export type SearchResult = { base: Game[]; expansions: Game[] };

/** A request without an answer for this long counts as failed. */
const LOAD_ANSWER_MS = 30_000;

@Injectable({ providedIn: 'root' })
export class GamesApi {
  private readonly http = inject(HttpClient);

  search(q: string): Promise<SearchResult> {
    return firstValueFrom(this.http.get<SearchResult>('/api/games/search', { params: { q } }));
  }

  async get(bggId: number): Promise<Game> {
    const res = await firstValueFrom(this.http.get<{ game: Game }>(`/api/games/${bggId}`));
    return res.game;
  }

  /** At most 20 IDs. Games BoardGameGeek doesn't know are left out. */
  async load(ids: number[]): Promise<Game[]> {
    const request = this.http.post<{ games: Game[] }>('/api/games/load', { ids }).pipe(timeout(LOAD_ANSWER_MS));
    return (await firstValueFrom(request)).games;
  }
}
