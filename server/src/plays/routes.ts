import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { playsById, shareStatements } from './viewers.js';

/**
 * Deletes the user's play in favour of the copy someone else logged. The delete only happens while
 * that copy exists and is shared with the user, checked in the same write: if both people choose the
 * other's copy at once, the second one is refused and one copy is left.
 */
async function replaceWith(db: D1Database, userId: string, id: string, otherId: string): Promise<void> {
  const now = new Date().toISOString();
  const [, deleted] = await db.batch([
    db.prepare('UPDATE sync_seq SET seq = seq + 1'),
    db
      .prepare(
        `UPDATE plays SET deleted = 1, updated_seq = (SELECT seq FROM sync_seq), updated_at = ?1
         WHERE id = ?2 AND user_id = ?3 AND deleted = 0 AND status = 'finished' AND EXISTS (
           SELECT 1 FROM plays o JOIN play_viewers v ON v.play_id = o.id
           WHERE o.id = ?4 AND o.user_id <> ?3 AND o.deleted = 0 AND o.status = 'finished' AND o.bgg_id = plays.bgg_id
             AND v.user_id = ?3 AND v.removed = 0)`,
      )
      .bind(now, id, userId, otherId),
    // Only if the play is now deleted. Each photo needs a sequence number of its own.
    db
      .prepare(
        `UPDATE play_photos SET deleted = 1, updated_seq = (SELECT seq FROM sync_seq) + gone.n, updated_at = ?1
         FROM (SELECT ph.id AS pid, ROW_NUMBER() OVER (ORDER BY ph.id) AS n FROM play_photos ph JOIN plays p ON p.id = ph.play_id
               WHERE ph.play_id = ?2 AND ph.user_id = ?3 AND ph.deleted = 0 AND p.user_id = ?3 AND p.deleted = 1) AS gone
         WHERE play_photos.id = gone.pid`,
      )
      .bind(now, id, userId),
    db.prepare('UPDATE sync_seq SET seq = seq + (SELECT COUNT(*) FROM play_photos WHERE play_id = ? AND user_id = ?)').bind(id, userId),
    ...shareStatements(db, playsById(userId, [id])),
  ]);
  if (deleted!.meta.changes === 0) {
    throw new ApiError('The other copy is gone, so yours was kept', 409);
  }
}

export const playsRoutes = new Hono<AppEnv>().use(authenticate).post('/:id/replace-with/:otherId', async (c) => {
  await replaceWith(c.env.DB, c.get('user').userId, c.req.param('id'), c.req.param('otherId'));
  return c.body(null, 204);
});
