import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { authenticate } from '../middleware/authenticate.js';
import { quietSince } from './access.js';

type Row = Record<string, unknown>;

/** Every open night the user is at, whole. A night left out is over, or the user is no longer there. */
async function openNights(db: D1Database, userId: string): Promise<{ nights: Row[] }> {
  const open = `SELECT n.id FROM game_nights n JOIN night_people me ON me.night_id = n.id
    WHERE me.person_id = ?1 AND me.deleted = 0 AND n.ended_at IS NULL AND n.last_activity_at > ?2`;
  const bind = (sql: string) => db.prepare(sql).bind(userId, quietSince(new Date()));
  const [nights, people, games, plays] = await db.batch<Row>([
    bind(`SELECT * FROM game_nights WHERE id IN (${open}) ORDER BY started_at`),
    bind(`SELECT * FROM night_people WHERE deleted = 0 AND night_id IN (${open}) ORDER BY created_at, id`),
    bind(`SELECT * FROM night_games WHERE deleted = 0 AND night_id IN (${open}) ORDER BY created_at, id`),
    // Only what everyone at the table can see: scores and players stay with the people in the play.
    bind(
      `SELECT p.id, p.night_id, p.bgg_id, p.game_name, p.status, p.user_id, u.username FROM plays p JOIN users u ON u.id = p.user_id
       WHERE p.deleted = 0 AND p.night_id IN (${open})
         AND EXISTS (SELECT 1 FROM night_people l WHERE l.night_id = p.night_id AND l.person_id = p.user_id)
       ORDER BY p.created_at, p.id`,
    ),
  ]);
  const of = (rows: Row[], night: Row) => rows.filter((row) => row['night_id'] === night['id']);
  const dates = (row: Row) => ({ createdAt: row['created_at'], updatedAt: row['updated_at'] });
  return {
    nights: nights!.results.map((night) => ({
      id: night['id'],
      startedBy: night['user_id'],
      hostUserId: night['host_user_id'],
      startedAt: night['started_at'],
      endedAt: night['ended_at'],
      lastActivityAt: night['last_activity_at'],
      ...dates(night),
      people: of(people!.results, night).map((row) => ({
        id: row['id'],
        nightId: row['night_id'],
        userId: row['person_id'],
        name: row['name'],
        sharesLists: row['shares_lists'] === null ? null : row['shares_lists'] === 1,
        ...dates(row),
      })),
      games: of(games!.results, night).map((row) => ({
        id: row['id'],
        nightId: row['night_id'],
        bggId: row['bgg_id'],
        name: row['name'],
        kind: row['kind'],
        ownerId: row['owner_id'],
        ...dates(row),
      })),
      plays: of(plays!.results, night).map((row) => ({
        id: row['id'],
        bggId: row['bgg_id'],
        gameName: row['game_name'],
        status: row['status'],
        userId: row['user_id'],
        loggedBy: row['username'],
      })),
    })),
  };
}

export const nightsRoutes = new Hono<AppEnv>()
  .use(authenticate)
  .get('/', async (c) => c.json(await openNights(c.env.DB, c.get('user').userId)));
