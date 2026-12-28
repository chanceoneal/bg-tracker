import { Hono } from 'hono';
import { sValidator } from '@hono/standard-validator';
import * as v from 'valibot';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { limitPerUser } from '../middleware/rate-limit.js';
import { MAX_PHOTO_BYTES } from '../plays/schemas.js';
import { playsOfPhotos, shareStatements } from '../plays/viewers.js';
import { rejectInvalid } from '../validation.js';
import { readScores } from './reader.js';
import { readingRequestSchema } from './reading-schemas.js';

/** Where a photo's image is kept in R2. */
export const photoKey = (userId: string, id: string) => `photos/${userId}/${id}.jpg`;

const TOO_BIG = 'Photos must be at most 3 MB';
const rateLimit = limitPerUser((env) => env.PHOTOS_LIMITER, 'Too many photo requests, try again in a minute');
const readingLimit = limitPerUser((env) => env.READING_LIMITER, 'Too many photo readings, try again in a minute');
const isUuid = (id: string) => v.is(v.pipe(v.string(), v.uuid()), id);

type PhotoRow = { user_id: string; deleted: number; uploaded: number };

/** A photo the user may see: their own, or one of a play shared with them. */
async function findVisible(db: D1Database, id: string, userId: string): Promise<PhotoRow> {
  if (!isUuid(id)) throw new ApiError('Photo id must be a UUID', 400);
  const row = await db
    .prepare(
      `SELECT ph.user_id, ph.deleted, ph.uploaded FROM play_photos ph WHERE ph.id = ?1 AND (ph.user_id = ?2 OR EXISTS (
         SELECT 1 FROM play_viewers v JOIN plays p ON p.id = v.play_id
         WHERE v.play_id = ph.play_id AND v.user_id = ?2 AND v.removed = 0 AND p.user_id = ph.user_id))`,
    )
    .bind(id, userId)
    .first<PhotoRow>();
  if (!row) throw new ApiError('No such photo', 404);
  return row;
}

async function findOwn(db: D1Database, id: string, userId: string): Promise<PhotoRow> {
  if (!isUuid(id)) throw new ApiError('Photo id must be a UUID', 400);
  const row = await db.prepare('SELECT user_id, deleted, uploaded FROM play_photos WHERE id = ?').bind(id).first<PhotoRow>();
  // Another user's photo answers as missing, so IDs reveal nothing.
  if (!row || row.user_id !== userId) throw new ApiError('No such photo', 404);
  return row;
}

async function canReadPhotos(db: D1Database, userId: string): Promise<boolean> {
  const row = await db.prepare('SELECT can_read_photos FROM users WHERE id = ?').bind(userId).first<{ can_read_photos: number }>();
  return row?.can_read_photos === 1;
}

const isJpeg = (bytes: Uint8Array) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/**
 * The images of play photos. A device writes the `play_photos` record through sync first, then
 * uploads the image here; `uploaded` on the record tells other devices it has arrived.
 */
export const photoRoutes = new Hono<AppEnv>()
  .use(authenticate)
  .use(rateLimit)
  .put('/:id', async (c) => {
    const { userId } = c.get('user');
    const id = c.req.param('id');
    const declared = Number(c.req.header('content-length') ?? '0');
    if (declared > MAX_PHOTO_BYTES) throw new ApiError(TOO_BIG, 413);
    const row = await findOwn(c.env.DB, id, userId);
    if (row.deleted) throw new ApiError('This photo was deleted', 410);

    const body = new Uint8Array(await c.req.arrayBuffer());
    if (body.length > MAX_PHOTO_BYTES) throw new ApiError(TOO_BIG, 413);
    if (!isJpeg(body)) throw new ApiError('Photos must be JPEG', 400);

    await c.env.PHOTOS.put(photoKey(userId, id), body, { httpMetadata: { contentType: 'image/jpeg' } });
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE sync_seq SET seq = seq + 1'),
      c.env.DB.prepare(
        'UPDATE play_photos SET uploaded = 1, updated_seq = (SELECT seq FROM sync_seq), updated_at = ? WHERE id = ? AND user_id = ?',
      ).bind(new Date().toISOString(), id, userId),
      // Viewers learn that the image has arrived.
      ...shareStatements(c.env.DB, playsOfPhotos(userId, [id])),
    ]);
    return c.body(null, 204);
  })
  // Before `/:id`, which would take "reading" for an id.
  .get('/reading', async (c) => c.json({ allowed: await canReadPhotos(c.env.DB, c.get('user').userId) }))
  .use('/:id/read', readingLimit)
  .post('/:id/read', sValidator('json', readingRequestSchema, rejectInvalid), async (c) => {
    const { userId } = c.get('user');
    const id = c.req.param('id')!;
    if (!(await canReadPhotos(c.env.DB, userId))) throw new ApiError("Your account can't read scores from photos", 403);
    const row = await findOwn(c.env.DB, id, userId);
    if (row.deleted) throw new ApiError('This photo was deleted', 410);
    const object = row.uploaded ? await c.env.PHOTOS.get(photoKey(userId, id)) : null;
    if (!object) throw new ApiError('No such photo', 404);
    return c.json(await readScores(c.env.AI, await object.arrayBuffer(), c.req.valid('json')));
  })
  .get('/:id', async (c) => {
    const { userId } = c.get('user');
    const id = c.req.param('id');
    const row = await findVisible(c.env.DB, id, userId);
    if (row.deleted || !row.uploaded) throw new ApiError('No such photo', 404);
    const object = await c.env.PHOTOS.get(photoKey(row.user_id, id));
    if (!object) throw new ApiError('No such photo', 404);
    return c.body(object.body, 200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
  });

/** Deletes the images of photos deleted over 30 days ago: at most 20, one R2 call and two D1 calls. */
export async function deleteOldPhotos(env: AppEnv['Bindings'], cutoff: string): Promise<void> {
  const { results } = await env.DB.prepare(
    'SELECT id, user_id FROM play_photos WHERE deleted = 1 AND uploaded = 1 AND updated_at < ? ORDER BY updated_at LIMIT 20',
  )
    .bind(cutoff)
    .all<{ id: string; user_id: string }>();
  if (results.length === 0) return;
  await env.PHOTOS.delete(results.map((r) => photoKey(r.user_id, r.id)));
  // No new sequence number: devices have nothing to learn from this.
  await env.DB.prepare(`UPDATE play_photos SET uploaded = 0 WHERE id IN (${results.map(() => '?').join(', ')})`)
    .bind(...results.map((r) => r.id))
    .run();
}
