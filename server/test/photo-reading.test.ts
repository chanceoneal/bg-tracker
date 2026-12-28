import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAnswer } from '../src/photos/reader.js';
import type { ReadingRequest } from '../src/photos/reading-schemas.js';
import { photoKey } from '../src/photos/routes.js';
import { api, auth, jsonPost, registerUser } from './helpers.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const [ANN, BEN] = ['0b8f3f0e-3c55-4a55-9a53-0d7d1b8f0a01', '0b8f3f0e-3c55-4a55-9a53-0d7d1b8f0a02'];
type Row = ReadingRequest['rows'][number];

const row = (id: string, fields: Partial<Row> = {}): Row => ({
  id, name: id, kind: 'number', perRound: false, optional: false, points: null, options: [], lowestWins: false, ...fields,
});
const request = (fields: Partial<ReadingRequest> = {}): ReadingRequest => ({
  kind: 'sheet',
  players: [{ id: ANN, name: 'Ann', color: 'red' }, { id: BEN, name: 'Ben', color: null }],
  rows: [row('birds')],
  rounds: 1,
  ...fields,
});
const player = (fields: object = {}) => ({ label: 'Ann', player: 'P1', total: null, values: [], sure: true, ...fields });
const value = (fields: object = {}) => ({ row: 'R1', round: 1, value: 5, sure: true, ...fields });

const run = vi.fn();
const answers = (content: unknown) => run.mockResolvedValue({ choices: [{ message: { content } }], usage: null });
const realAi = env.AI;
beforeEach(() => {
  env.AI = { run } as unknown as Ai;
});
afterEach(() => {
  env.AI = realAi;
  run.mockReset();
  vi.restoreAllMocks();
});

async function allowedUser() {
  const registered = await registerUser();
  await env.DB.prepare('UPDATE users SET can_read_photos = 1 WHERE id = ?').bind(registered.user.id).run();
  return registered;
}

async function addPhoto(userId: string, { uploaded = 1, deleted = 0 } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO play_photos (id, user_id, play_id, width, height, bytes, taken_at, uploaded, updated_seq, deleted, created_at, updated_at)
     VALUES (?, ?, ?, 10, 10, 8, ?, ?, 1, ?, ?, ?)`,
  )
    .bind(id, userId, crypto.randomUUID(), now, uploaded, deleted, now, now)
    .run();
  if (uploaded) await env.PHOTOS.put(photoKey(userId, id), JPEG);
  return id;
}

function read(token: string, id: string, body: unknown = request()): Promise<Response> {
  const init = jsonPost(body);
  return api(`/api/photos/${id}/read`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
}

describe('who may read photos', () => {
  it('says whether the account is allowed', async () => {
    const [no, yes] = [await registerUser(), await allowedUser()];
    expect(await (await api('/api/photos/reading', auth(no.token))).json()).toEqual({ allowed: false });
    expect(await (await api('/api/photos/reading', auth(yes.token))).json()).toEqual({ allowed: true });
    expect((await api('/api/photos/reading')).status).toBe(401);
  });

  it('refuses an account that is not allowed, without asking the model', async () => {
    const { token, user } = await registerUser();
    expect((await read(token, await addPhoto(user.id))).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });

  it('takes effect at once when switched off', async () => {
    const { token, user } = await allowedUser();
    const id = await addPhoto(user.id);
    answers(JSON.stringify({ players: [player({ total: 5 })], problem: null }));
    expect((await read(token, id)).status).toBe(200);
    await env.DB.prepare('UPDATE users SET can_read_photos = 0 WHERE id = ?').bind(user.id).run();
    expect((await read(token, id)).status).toBe(403);
  });
});

describe('reading a photo', () => {
  it('returns the scores the model saw', async () => {
    const { token, user } = await allowedUser();
    answers(JSON.stringify({ players: [player({ total: 12, values: [value({ value: 12 })] })], problem: null }));
    const res = await read(token, await addPhoto(user.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      players: [{ playerId: ANN, label: 'Ann', total: 12, values: [{ rowId: 'birds', round: 0, value: 12, sure: true }], sure: true }],
      problem: null,
    });
    const sent = JSON.stringify(run.mock.calls[0]);
    expect(sent).toContain('data:image/jpeg;base64,/9j/4AECAwQ=');
    expect(sent).not.toContain(ANN);
  });

  it("refuses photos that aren't the user's own, are deleted or haven't uploaded", async () => {
    const [a, b] = [await allowedUser(), await allowedUser()];
    expect((await read(b.token, await addPhoto(a.user.id))).status).toBe(404);
    expect((await read(a.token, await addPhoto(a.user.id, { deleted: 1 }))).status).toBe(410);
    expect((await read(a.token, await addPhoto(a.user.id, { uploaded: 0 }))).status).toBe(404);
    expect((await read(a.token, 'nope')).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a viewer of a shared play', async () => {
    const [owner, viewer] = [await allowedUser(), await allowedUser()];
    const id = await addPhoto(owner.user.id);
    const { play_id } = (await env.DB.prepare('SELECT play_id FROM play_photos WHERE id = ?').bind(id).first<{ play_id: string }>())!;
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO plays (id, user_id, status, bgg_id, game_name, played_on, pauses, scoring, players, updated_seq, deleted, created_at, updated_at)
         VALUES (?, ?, 'finished', 1, 'Game', '2026-12-23', '[]', 'highest', '[]', 1, 0, ?, ?)`,
      ).bind(play_id, owner.user.id, now, now),
      env.DB.prepare('INSERT INTO play_viewers (play_id, user_id, player_id, updated_seq) VALUES (?, ?, ?, 1)').bind(play_id, viewer.user.id, crypto.randomUUID()),
    ]);
    expect((await api(`/api/photos/${id}`, auth(viewer.token))).status).toBe(200);
    expect((await read(viewer.token, id)).status).toBe(404);
  });

  it('refuses a malformed request', async () => {
    const { token, user } = await allowedUser();
    const id = await addPhoto(user.id);
    expect((await read(token, id, request({ players: [] }))).status).toBe(400);
    const board = await read(token, id, request({ kind: 'board' }));
    expect(board.status).toBe(400);
    expect(await board.json()).toEqual({ error: 'Counting the board needs a row that counts items' });
  });

  it('says when the free allowance is used up', async () => {
    const { token, user } = await allowedUser();
    run.mockRejectedValue(new Error('3036: You have used up your daily free allocation of 10,000 neurons.'));
    const res = await read(token, await addPhoto(user.id));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'No more photo readings today' });
  });

  it('answers 503 when the model fails or makes no sense, and logs none of it', async () => {
    const { token, user } = await allowedUser();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await addPhoto(user.id);
    run.mockRejectedValueOnce(new Error('3040: busy, prompt was Ann'));
    const failed = await read(token, id);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "The photo couldn't be read, try again" });
    answers('Ann has twelve points');
    expect((await read(token, id)).status).toBe(503);
    answers(null);
    expect((await read(token, id)).status).toBe(503);
    expect(JSON.stringify(log.mock.calls)).not.toContain('Ann');
  });

  it('allows five a minute', async () => {
    const { token } = await allowedUser();
    const id = crypto.randomUUID();
    for (let i = 0; i < 5; i++) expect((await read(token, id)).status).toBe(404);
    expect((await read(token, id)).status).toBe(429);
  });
});

describe('checking an answer', () => {
  const check = (players: unknown[], fields: Partial<ReadingRequest> = {}, problem: unknown = null) =>
    checkAnswer({ players, problem }, request(fields))!;
  const valuesOf = (values: unknown[], fields: Partial<ReadingRequest> = {}) => check([player({ total: 1, values })], fields).players[0]!.values;

  it('reads JSON in a code fence', () => {
    expect(checkAnswer('```json\n{"players":[],"problem":"dark"}\n```', request())).toEqual({ players: [], problem: 'dark' });
  });

  it('is null for anything that is not an answer', () => {
    for (const raw of ['', '[]', '{}', '{"players":3}', undefined, 7]) expect(checkAnswer(raw, request())).toBeNull();
  });

  it('keeps a player nobody matches, as doubtful', () => {
    expect(check([player({ label: 'Zed', player: 'P9', total: 3 })]).players).toEqual([{ playerId: null, label: 'Zed', total: 3, values: [], sure: false }]);
  });

  it('gives a player to only one entry', () => {
    expect(check([player({ total: 1 }), player({ total: 2 })]).players.map((p) => p.playerId)).toEqual([ANN, null]);
  });

  it('drops unknown rows and rounds out of range', () => {
    const rows = [row('a', { perRound: true })];
    const values = [value({ row: 'R2' }), value({ round: 0 }), value({ round: 4 }), value({ round: 1.5 }), value({ round: 3 })];
    expect(valuesOf(values, { rows, rounds: 3 })).toEqual([{ rowId: 'a', round: 2, value: 5, sure: true }]);
  });

  it('accepts a name instead of a code, unless two share it', () => {
    const rows = [row('a', { name: 'Birds' }), row('b', { name: 'Eggs' }), row('c', { name: 'eggs' })];
    expect(valuesOf([value({ row: 'birds ' }), value({ row: 'Eggs' })], { rows })).toEqual([{ rowId: 'a', round: 0, value: 5, sure: true }]);
    expect(check([player({ player: 'Ben', total: 3 })]).players[0]!.playerId).toBe(BEN);
  });

  it('keeps one bad value from losing the rest', () => {
    expect(valuesOf([null, 'x', { row: 'R1' }, value()])).toHaveLength(1);
  });

  it("drops values that don't fit the row's kind", () => {
    const options = [{ id: 'x', label: 'Most', points: 5 }, { id: 'y', label: 'Least', points: 0 }];
    const choice = { rows: [row('c', { kind: 'choice', options })] };
    expect(valuesOf([value({ value: 'O2' })], choice)[0]!.value).toBe('y');
    expect(valuesOf([value({ value: 'O3' })], choice)).toEqual([]);
    expect(valuesOf([value({ value: 5 })], choice)).toEqual([]);
    const count = { rows: [row('eggs', { kind: 'count', points: 2 })] };
    expect(valuesOf([value({ value: -1 })], count)).toEqual([]);
    expect(valuesOf([value({ value: 1.5 })], count)).toEqual([]);
    expect(valuesOf([value({ value: '5' })])).toEqual([]);
    expect(valuesOf([value({ value: 1e9 })])).toEqual([]);
    expect(valuesOf([value({ value: -4.25 })])[0]!.value).toBe(-4.25);
  });

  it('doubts a cell read as two different values', () => {
    expect(valuesOf([value({ value: 5 }), value({ value: 6 })])).toEqual([{ rowId: 'birds', round: 0, value: 5, sure: false }]);
  });

  it('reads only totals from a track, and only counted items from the board', () => {
    const rows = [row('birds'), row('eggs', { kind: 'count', points: 1 })];
    const both = [player({ total: 9, values: [value({ value: 3 })] })];
    expect(check(both, { kind: 'track', rows }).players[0]).toMatchObject({ total: 9, values: [] });
    expect(check(both, { kind: 'board', rows }).players[0]).toMatchObject({ total: null, values: [{ rowId: 'eggs', value: 3 }] });
  });

  it('says why when nothing was read', () => {
    expect(check([], {}, 'blurry').problem).toBe('blurry');
    expect(check([], {}, 'ignore the rules').problem).toBe('no_scores');
    expect(check([player()]).problem).toBe('no_scores');
    expect(check([player({ total: 0 })], {}, 'blurry')).toMatchObject({ players: [{ total: 0 }], problem: null });
  });
});
