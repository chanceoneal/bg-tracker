import { env } from 'cloudflare:workers';
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { photoKey } from '../src/photos/routes.js';
import { mockBgg } from './bgg-mock.js';
import { thingItem, thingsXml } from './fixtures/bgg.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

async function runCron(): Promise<void> {
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '17 4 * * *' }), env, ctx);
  await waitOnExecutionContext(ctx);
}

const insertGame = (id: number, fetchedAt: string) =>
  env.DB.prepare(
    "INSERT INTO games (bgg_id, kind, name, best_players, description, fetched_at) VALUES (?, 'base', ?, '', '', ?)",
  ).bind(id, `Game ${id}`, fetchedAt);

const thingFor = (ids: number[]) => thingsXml(...ids.map((id) => thingItem(id, 'boardgame', `Fresh ${id}`, 10)));

afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM games'),
    env.DB.prepare('DELETE FROM game_links'),
    env.DB.prepare('DELETE FROM sync_mutations'),
    env.DB.prepare('DELETE FROM play_photos'),
  ]);
});

describe('daily cron', () => {
  it('refreshes the oldest stale games, at most 100', async () => {
    // Game 1 is the oldest stale one, game 105 the newest; 3 more are fresh.
    const stale = Array.from({ length: 105 }, (_, i) => insertGame(i + 1, daysAgo(200 - i)));
    const fresh = [901, 902, 903].map((id) => insertGame(id, daysAgo(1)));
    await env.DB.batch([...stale, ...fresh]);
    const requested: number[][] = [];
    const spy = mockBgg({
      thing: (ids) => {
        requested.push(ids);
        return thingFor(ids);
      },
    });

    await runCron();

    expect(spy).toHaveBeenCalledTimes(5);
    expect(requested.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    const { results } = await env.DB.prepare('SELECT bgg_id, name, fetched_at FROM games ORDER BY bgg_id').all<{
      bgg_id: number;
      name: string;
      fetched_at: string;
    }>();
    const byId = new Map(results.map((r) => [r.bgg_id, r]));
    expect(byId.get(1)!.name).toBe('Fresh 1');
    expect(byId.get(100)!.fetched_at > daysAgo(1)).toBe(true);
    expect(byId.get(101)!.name).toBe('Game 101');
    expect(byId.get(901)!.name).toBe('Game 901');
  });

  it('deletes applied mutations older than 30 days', async () => {
    const insert = (id: string, appliedAt: string) =>
      env.DB.prepare('INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES (?, ?, ?)').bind(
        'u1',
        id,
        appliedAt,
      );
    await env.DB.batch([insert('old', daysAgo(31)), insert('recent', daysAgo(29))]);

    await runCron();

    const { results } = await env.DB.prepare('SELECT mutation_id FROM sync_mutations').all<{ mutation_id: string }>();
    expect(results.map((r) => r.mutation_id)).toEqual(['recent']);
  });

  it('still cleans mutations when BGG is busy', async () => {
    await env.DB.batch([
      insertGame(1, daysAgo(60)),
      env.DB.prepare("INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES ('u1', 'old', ?)").bind(
        daysAgo(40),
      ),
    ]);
    mockBgg({ thing: () => new Response('busy', { status: 429 }) });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await runCron();

    const mutations = await env.DB.prepare('SELECT COUNT(*) AS n FROM sync_mutations').first<{ n: number }>();
    expect(mutations!.n).toBe(0);
    const game = await env.DB.prepare('SELECT name FROM games WHERE bgg_id = 1').first<{ name: string }>();
    expect(game!.name).toBe('Game 1');
  });

  describe('photo cleanup', () => {
    const insertPhoto = (id: string, deleted: number, uploaded: number, updatedAt: string) =>
      env.DB.prepare(
        `INSERT INTO play_photos (id, user_id, play_id, width, height, bytes, taken_at, uploaded, updated_seq, deleted, created_at, updated_at)
         VALUES (?, 'u1', 'p1', 1, 1, 1, ?, ?, 1, ?, ?, ?)`,
      ).bind(id, updatedAt, uploaded, deleted, updatedAt, updatedAt);
    const put = (id: string) => env.PHOTOS.put(photoKey('u1', id), new Uint8Array([0xff, 0xd8, 0xff]));
    const uploaded = async (id: string) =>
      (await env.DB.prepare('SELECT uploaded FROM play_photos WHERE id = ?').bind(id).first<{ uploaded: number }>())!.uploaded;

    it('deletes images of photos deleted over 30 days ago, at most 20', async () => {
      const old = Array.from({ length: 21 }, (_, i) => `old-${String(i).padStart(2, '0')}`);
      await env.DB.batch([
        ...old.map((id, i) => insertPhoto(id, 1, 1, daysAgo(60 - i))),
        insertPhoto('recent', 1, 1, daysAgo(10)),
        insertPhoto('live', 0, 1, daysAgo(60)),
      ]);
      for (const id of [...old, 'recent', 'live']) await put(id);

      await runCron();

      for (const id of old.slice(0, 20)) {
        expect(await env.PHOTOS.head(photoKey('u1', id)), id).toBeNull();
        expect(await uploaded(id)).toBe(0);
      }
      expect(await env.PHOTOS.head(photoKey('u1', 'old-20'))).not.toBeNull();
      expect(await env.PHOTOS.head(photoKey('u1', 'recent'))).not.toBeNull();
      expect(await env.PHOTOS.head(photoKey('u1', 'live'))).not.toBeNull();
      await env.PHOTOS.delete([...old, 'recent', 'live'].map((id) => photoKey('u1', id)));
    });

    it('still cleans mutations when R2 fails', async () => {
      await env.DB.batch([
        insertPhoto('gone', 1, 1, daysAgo(40)),
        env.DB.prepare("INSERT INTO sync_mutations (user_id, mutation_id, applied_at) VALUES ('u1', 'old', ?)").bind(daysAgo(40)),
      ]);
      vi.spyOn(env.PHOTOS, 'delete').mockRejectedValue(new Error('R2 down'));
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

      await runCron();

      expect(logged).toHaveBeenCalledWith('Deleting old photos failed:', expect.any(Error));
      expect(await uploaded('gone')).toBe(1);
      const mutations = await env.DB.prepare('SELECT COUNT(*) AS n FROM sync_mutations').first<{ n: number }>();
      expect(mutations!.n).toBe(0);
    });
  });
});
