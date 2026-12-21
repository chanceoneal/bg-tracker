import type { Env } from '../env.js';
import type { GameKind } from '../collection/types.js';
import { ApiError } from '../errors.js';
import {
  isResult,
  parseCollection,
  parseSearch,
  parseThings,
  type ParsedCollectionItem,
  type ParsedGame,
  type ParsedSearchItem,
} from './parse.js';

const BASE_URL = 'https://boardgamegeek.com/xmlapi2';
const BATCH_SIZE = 20;

/** BGG's answer to a collection request for a username it doesn't know. Status 200, no `<items>` root. */
const UNKNOWN_USER = /<errors[\s>][\s\S]*Invalid username specified/;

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

  /**
   * Reads one kind of a user's collection, without status filters. Returns null while BGG is still preparing it
   * (202): BGG prepares it in the background, so the caller asks again later rather than this client waiting.
   */
  async collection(username: string, kind: GameKind): Promise<ParsedCollectionItem[] | null> {
    const params = new URLSearchParams({ username });
    if (kind === 'base') params.set('excludesubtype', 'boardgameexpansion');
    else params.set('subtype', 'boardgameexpansion');
    params.set('brief', '1');
    const body = await this.ask(`/collection?${params}`, { preparing: 'answer', accept: (b) => UNKNOWN_USER.test(b) });
    if (body === null) return null;
    if (!isResult(body)) throw new ApiError(`No BoardGameGeek user is named "${username}"`, 404);
    return parseCollection(body);
  }

  private async get(path: string): Promise<string> {
    return (await this.ask(path, { preparing: 'retry' }))!;
  }

  /**
   * Sends one request, retrying once on a busy answer, and returns the body of a result.
   * With `preparing: 'answer'` a 202 returns null at once instead. `accept` lets through a body that isn't a result.
   */
  private async ask(
    path: string,
    options: { preparing: 'retry' | 'answer'; accept?: (body: string) => boolean },
  ): Promise<string | null> {
    if (!this.token) {
      console.error('BGG_TOKEN is not set.');
      throw new ApiError('BoardGameGeek is not configured', 500);
    }
    const init = { headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'BgTracker/1.0' } };
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await this.sleep(this.retryDelayMs);
      const response = await fetch(`${BASE_URL}${path}`, init);
      if (response.status === 202 && options.preparing === 'answer') {
        await response.body?.cancel();
        return null;
      }
      if (response.ok && response.status !== 202) {
        const body = await response.text();
        if (isResult(body) || options.accept?.(body)) return body;
        console.error(`BGG answered ${path.split('?')[0]} without a result`);
        continue;
      }
      await response.body?.cancel();
      if (!busy(response.status)) {
        console.error(`BGG responded ${response.status} for ${path.split('?')[0]}`);
        throw new ApiError('BoardGameGeek returned an unexpected response', 502);
      }
    }
    throw new ApiError('BoardGameGeek is busy, try again shortly', 503);
  }
}

/** BGG answers 202 while it is still preparing a result. */
function busy(status: number): boolean {
  return status === 202 || status === 429 || status >= 500;
}

/** Builds the client from Worker bindings. */
export function bggClient(env: Env): BggClient {
  return new BggClient(env.BGG_TOKEN, Number(env.BGG_RETRY_DELAY_MS ?? 2000));
}
