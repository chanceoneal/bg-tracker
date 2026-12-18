import type { ParsedGame } from '../bgg/parse.js';
import type { Game, GameRef } from './types.js';

const IMAGE_HOST = 'https://cf.geekdo-images.com/';

/** Rewrites BGG image URLs to the same-origin proxy so the service worker can cache them. */
export function proxiedImageUrl(url: string | null): string | null {
  return url?.startsWith(IMAGE_HOST) ? `/img/bgg/${url.slice(IMAGE_HOST.length)}` : url;
}

type GameRow = {
  bgg_id: number;
  kind: 'base' | 'expansion';
  name: string;
  year: number | null;
  min_players: number | null;
  max_players: number | null;
  best_players: string;
  min_time: number | null;
  max_time: number | null;
  playing_time: number | null;
  weight: number | null;
  bgg_rating: number | null;
  bgg_ratings_count: number | null;
  description: string;
  image_url: string | null;
  thumbnail_url: string | null;
  fetched_at: string;
};

type LinkRow = { base_bgg_id: number; expansion_bgg_id: number; base_name: string; expansion_name: string };

function groupBy<T>(items: T[], key: (item: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

const placeholders = (n: number) => Array(n).fill('?').join(',');

/** Stores games in one batch. A base game replaces its outgoing links, an expansion its inbound links. */
export async function upsertGames(db: D1Database, games: ParsedGame[], fetchedAt: string): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  const insertLink = db.prepare(
    'INSERT OR REPLACE INTO game_links (base_bgg_id, expansion_bgg_id, base_name, expansion_name) VALUES (?, ?, ?, ?)',
  );
  for (const g of games) {
    statements.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO games (bgg_id, kind, name, year, min_players, max_players, best_players, min_time,
             max_time, playing_time, weight, bgg_rating, bgg_ratings_count, description, image_url, thumbnail_url, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          g.bggId, g.kind, g.name, g.year, g.minPlayers, g.maxPlayers, g.bestPlayers.join(','), g.minTime,
          g.maxTime, g.playingTime, g.weight, g.bggRating, g.bggRatingsCount, g.description, g.imageUrl,
          g.thumbnailUrl, fetchedAt,
        ),
    );
    if (g.kind === 'base') {
      statements.push(db.prepare('DELETE FROM game_links WHERE base_bgg_id = ?').bind(g.bggId));
      for (const e of g.expansions) statements.push(insertLink.bind(g.bggId, e.bggId, g.name, e.name));
    } else {
      statements.push(db.prepare('DELETE FROM game_links WHERE expansion_bgg_id = ?').bind(g.bggId));
      for (const b of g.baseGames) statements.push(insertLink.bind(b.bggId, g.bggId, b.name, g.name));
    }
  }
  if (statements.length > 0) await db.batch(statements);
}

/** Reads games with their links from either side. Games not stored are left out. */
export async function getGames(db: D1Database, ids: number[]): Promise<Game[]> {
  if (ids.length === 0) return [];
  const marks = placeholders(ids.length);
  const [gameRows, expansionRows, baseRows] = await db.batch([
    db.prepare(`SELECT * FROM games WHERE bgg_id IN (${marks})`).bind(...ids),
    db.prepare(`SELECT * FROM game_links WHERE base_bgg_id IN (${marks}) ORDER BY expansion_name`).bind(...ids),
    db.prepare(`SELECT * FROM game_links WHERE expansion_bgg_id IN (${marks}) ORDER BY base_name`).bind(...ids),
  ]);
  const expansions = groupBy(expansionRows!.results as LinkRow[], (l) => l.base_bgg_id);
  const bases = groupBy(baseRows!.results as LinkRow[], (l) => l.expansion_bgg_id);
  const refs = (links: LinkRow[] | undefined, side: 'base' | 'expansion'): GameRef[] =>
    (links ?? []).map((l) =>
      side === 'base'
        ? { bggId: l.base_bgg_id, name: l.base_name }
        : { bggId: l.expansion_bgg_id, name: l.expansion_name },
    );
  return (gameRows!.results as GameRow[]).map((r) => ({
    bggId: r.bgg_id,
    kind: r.kind,
    name: r.name,
    year: r.year,
    minPlayers: r.min_players,
    maxPlayers: r.max_players,
    bestPlayers: r.best_players ? r.best_players.split(',').map(Number) : [],
    minTime: r.min_time,
    maxTime: r.max_time,
    playingTime: r.playing_time,
    weight: r.weight,
    bggRating: r.bgg_rating,
    bggRatingsCount: r.bgg_ratings_count,
    description: r.description,
    imageUrl: proxiedImageUrl(r.image_url),
    thumbnailUrl: proxiedImageUrl(r.thumbnail_url),
    fetchedAt: r.fetched_at,
    expansions: refs(expansions.get(r.bgg_id), 'expansion'),
    baseGames: refs(bases.get(r.bgg_id), 'base'),
  }));
}

/** IDs of games last fetched before `olderThan`, oldest first. */
export async function staleGameIds(db: D1Database, olderThan: string, limit: number): Promise<number[]> {
  const { results } = await db
    .prepare('SELECT bgg_id FROM games WHERE fetched_at < ? ORDER BY fetched_at LIMIT ?')
    .bind(olderThan, limit)
    .all<{ bgg_id: number }>();
  return results.map((r) => r.bgg_id);
}
