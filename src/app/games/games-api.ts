import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Game } from './game.types';

export type SearchResult = { base: Game[]; expansions: Game[] };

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
}
