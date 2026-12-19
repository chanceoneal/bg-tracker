import { TestBed } from '@angular/core/testing';
import { HttpTestingController } from '@angular/common/http/testing';

import { AuthService } from '../services/auth.service';
import { CachedGame } from '../sync/app-db';

/** Test helper: logs a user in through the API mock, which opens their database. */
export function loginAs(id: string): void {
  TestBed.inject(AuthService).login({ email: `${id}@b.co`, password: 'hunter22' });
  TestBed.inject(HttpTestingController)
    .expectOne('/api/auth/login')
    .flush({ token: 't', user: { id, email: `${id}@b.co`, username: id } });
  TestBed.tick();
}

/** Test helper: a stored game with nothing known but its name. */
export function makeGame(bggId: number, name: string, extra: Partial<CachedGame> = {}): CachedGame {
  return {
    bggId, kind: 'base', name, year: null, minPlayers: null, maxPlayers: null, bestPlayers: [], minTime: null,
    maxTime: null, playingTime: null, weight: null, bggRating: null, bggRatingsCount: null, description: '',
    imageUrl: null, thumbnailUrl: null, fetchedAt: '2026-12-18T00:00:00Z', expansions: [], baseGames: [],
    cachedAt: Date.now(), ...extra,
  };
}
