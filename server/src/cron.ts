import { bggClient } from './bgg/client.js';
import type { Env } from './env.js';
import { staleGameIds, upsertGames } from './games/store.js';
import { deleteOldPhotos } from './photos/routes.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REFRESH = 100;

/** Re-fetches games older than 30 days: 100 IDs is 5 BGG calls and one batched write. */
async function refreshStaleGames(env: Env, now: number): Promise<void> {
  const ids = await staleGameIds(env.DB, new Date(now - 30 * DAY_MS).toISOString(), MAX_REFRESH);
  if (ids.length === 0) return;
  const games = await bggClient(env).things(ids);
  await upsertGames(env.DB, games, new Date(now).toISOString());
}

/** Daily: refresh stale games, delete the images of long-deleted photos, then prune expired password reset links and sync mutation records no retry can still reference. */
export async function scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
  const now = Date.now();
  try {
    await refreshStaleGames(env, now);
  } catch (error) {
    console.error('Refreshing stale games failed:', error);
  }
  try {
    await deleteOldPhotos(env, new Date(now - 30 * DAY_MS).toISOString());
  } catch (error) {
    console.error('Deleting old photos failed:', error);
  }
  await env.DB.prepare('DELETE FROM password_resets WHERE expires_at < ?').bind(new Date(now).toISOString()).run();
  await env.DB.prepare('DELETE FROM sync_mutations WHERE applied_at < ?')
    .bind(new Date(now - 30 * DAY_MS).toISOString())
    .run();
}
