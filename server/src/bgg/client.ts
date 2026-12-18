import type { Env } from '../env.js';
import { ApiError } from '../errors.js';
import { parseSearch, parseThings, type ParsedGame, type ParsedSearchItem } from './parse.js';

const BASE_URL = 'https://boardgamegeek.com/xmlapi2';
const BATCH_SIZE = 20;

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class BggClient {
  constructor(
    private token: string | undefined,
    private retryDelayMs = 2000,
    private sleep: (ms: number) => Promise<void> = defaultSleep,
  ) {}

  async search(query: string): Promise<ParsedSearchItem[]> {
    const params = new URLSearchParams({ query, type: 'boardgame,boardgameexpansion' });
    return parseSearch(await this.get(`/search?${params}`));
  }

  /** Fetches details in sequential batches of 20 (BGG's limit per request). */
  async things(ids: number[]): Promise<ParsedGame[]> {
    const games: ParsedGame[] = [];
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const batch = ids.slice(i, i + BATCH_SIZE);
      games.push(...parseThings(await this.get(`/thing?id=${batch.join(',')}&stats=1`)));
    }
    return games;
  }

  private async get(path: string): Promise<string> {
    if (!this.token) {
      console.error('BGG_TOKEN is not set.');
      throw new ApiError('BoardGameGeek is not configured', 500);
    }
    const init = { headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'BgTracker/1.0' } };
    let response = await fetch(`${BASE_URL}${path}`, init);
    if (retryable(response.status)) {
      await this.sleep(this.retryDelayMs);
      response = await fetch(`${BASE_URL}${path}`, init);
    }
    if (retryable(response.status)) {
      throw new ApiError('BoardGameGeek is busy, try again shortly', 503);
    }
    if (!response.ok) {
      console.error(`BGG responded ${response.status} for ${path}`);
      throw new ApiError('BoardGameGeek returned an unexpected response', 502);
    }
    return response.text();
  }
}

function retryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Builds the client from Worker bindings. */
export function bggClient(env: Env): BggClient {
  return new BggClient(env.BGG_TOKEN, Number(env.BGG_RETRY_DELAY_MS ?? 2000));
}
