import { describe, expect, it } from 'vitest';
import { api, auth, jsonPost, registerUser } from './helpers.js';

type Result = { mutationId: string; status: 'ok' | 'rejected'; reason?: string };

async function push(token: string, table: string, op: 'upsert' | 'delete', record: Record<string, unknown>): Promise<Result> {
  const mutation = { mutationId: crypto.randomUUID(), table, op, record };
  const init = jsonPost({ mutations: [mutation] });
  const res = await api('/api/sync/push', { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  return (await res.json<{ results: Result[] }>()).results[0]!;
}

async function pulled(token: string, table: string): Promise<Record<string, unknown>[]> {
  const res = await api('/api/sync/pull?since=0', auth(token));
  const body = await res.json<{ changes: Record<string, Record<string, unknown>[]> }>();
  return body.changes[table] ?? [];
}

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 21, 19, 0) + minutes * 60_000).toISOString();

const person = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  guestId: crypto.randomUUID(),
  isMe: false,
  name: 'Sam',
  score: 74,
  team: null,
  won: false,
  ...over,
});

const play = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  status: 'finished',
  bggId: 295947,
  placeholderId: null,
  gameName: 'Cascadia',
  playedOn: '2026-12-21',
  setupStartedAt: at(0),
  gameStartedAt: at(6),
  endedAt: at(60),
  pauses: [{ start: at(20), end: at(25) }],
  scoring: 'highest',
  coopResult: null,
  players: [
    person({ guestId: null, isMe: true, name: 'Chance', score: 81 }),
    person({ name: 'Priya', score: 87.5, won: true }),
    person(),
  ],
  notes: null,
  ...over,
});

describe('syncing plays', () => {
  it('stores a play and returns it', async () => {
    const { token } = await registerUser();
    const record = play();
    expect(await push(token, 'plays', 'upsert', record)).toMatchObject({ status: 'ok' });
    const [stored] = await pulled(token, 'plays');
    expect(stored).toMatchObject({ ...record, deleted: false });
  });

  it('stores a play in progress with an open pause', async () => {
    const { token } = await registerUser();
    const record = play({ status: 'in_progress', endedAt: null, pauses: [{ start: at(20), end: null }] });
    expect(await push(token, 'plays', 'upsert', record)).toMatchObject({ status: 'ok' });
  });

  it('stores a co-op loss and a placeholder play', async () => {
    const { token } = await registerUser();
    const coop = play({ scoring: 'coop', coopResult: 'lost', players: [person({ won: false }), person({ won: false })] });
    expect(await push(token, 'plays', 'upsert', coop)).toMatchObject({ status: 'ok' });
    const placeholder = play({ bggId: null, placeholderId: crypto.randomUUID(), setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [] });
    expect(await push(token, 'plays', 'upsert', placeholder)).toMatchObject({ status: 'ok' });
  });

  const twentyOne = Array.from({ length: 21 }, () => person());
  const sameId = crypto.randomUUID();
  it.each([
    ['both a game and a placeholder', { placeholderId: crypto.randomUUID() }, 'A play needs either a game or a placeholder, not both'],
    ['neither a game nor a placeholder', { bggId: null }, 'A play needs either a game or a placeholder, not both'],
    ['an unknown status', { status: 'paused' }, 'status must be in_progress or finished'],
    ['a bad date', { playedOn: '2026-13-01' }, 'playedOn must be a date (YYYY-MM-DD)'],
    ['a bad timestamp', { endedAt: 'yesterday' }, 'endedAt must be a timestamp'],
    ['a co-op result without co-op', { coopResult: 'won' }, 'coopResult is only for co-op games'],
    ['a co-op player whose result differs', { scoring: 'coop', coopResult: 'won', players: [person({ won: true }), person({ won: false })] }, "Every player's result must match the co-op result"],
    ['no players', { players: [] }, 'A play needs at least one player'],
    ['21 players', { players: twentyOne }, 'A play can have at most 20 players'],
    ['two players with one id', { players: [person({ id: sameId }), person({ id: sameId })] }, 'Player ids must be unique'],
    ['two players who are you', { players: [person({ isMe: true }), person({ isMe: true })] }, 'Only one player can be you'],
    ['a 51-character player name', { players: [person({ name: 'x'.repeat(51) })] }, 'Player name must be at most 50 characters'],
    ['a score with three decimals', { players: [person({ score: 1.234 })] }, 'Scores may have at most two decimals'],
    ['a team without team scoring', { players: [person({ team: 'Team 1' })] }, 'Teams are only for team games'],
    ['notes over 2000 characters', { notes: 'x'.repeat(2001) }, 'Notes must be at most 2000 characters'],
    ['the game starting before setup', { setupStartedAt: at(10), gameStartedAt: at(6) }, 'Play times are out of order'],
    ['the end before the game', { endedAt: at(5) }, 'Play times are out of order'],
    ['overlapping pauses', { pauses: [{ start: at(20), end: at(30) }, { start: at(25), end: at(35) }] }, "Pauses must be in order, not overlap and fall inside the play's times"],
    ['pauses out of order', { pauses: [{ start: at(30), end: at(35) }, { start: at(20), end: at(25) }] }, "Pauses must be in order, not overlap and fall inside the play's times"],
    ['a pause after the end', { pauses: [{ start: at(55), end: at(65) }] }, "Pauses must be in order, not overlap and fall inside the play's times"],
    ['a pause before the start', { pauses: [{ start: at(-5), end: at(2) }] }, "Pauses must be in order, not overlap and fall inside the play's times"],
    ['an open pause on a finished play', { pauses: [{ start: at(20), end: null }] }, "Pauses must be in order, not overlap and fall inside the play's times"],
    ['51 pauses', { pauses: Array.from({ length: 51 }, (_, i) => ({ start: at(7 + i * 0.5), end: at(7 + i * 0.5 + 0.1) })) }, 'A play can have at most 50 pauses'],
  ])('refuses %s', async (_label, over, reason) => {
    const { token } = await registerUser();
    expect(await push(token, 'plays', 'upsert', play(over))).toMatchObject({ status: 'rejected', reason });
    expect(await pulled(token, 'plays')).toEqual([]);
  });
});

describe('syncing guests, ratings and photo records', () => {
  const guest = (over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), name: 'Sam', linkedUserId: null, ...over });
  const rating = (over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), bggId: 295947, rating: 8, ratedAt: at(0), ...over });
  const photo = (over: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(),
    playId: crypto.randomUUID(),
    width: 2000,
    height: 1500,
    bytes: 400_000,
    takenAt: at(30),
    ...over,
  });

  it.each([
    ['guests', guest()],
    ['ratings', rating()],
    ['play_photos', photo()],
  ])('stores %s', async (table, record) => {
    const { token } = await registerUser();
    expect(await push(token, table, 'upsert', record)).toMatchObject({ status: 'ok' });
    expect((await pulled(token, table))[0]).toMatchObject(record);
  });

  it.each([
    ['guests', guest({ name: ' ' }), 'Name is required'],
    ['guests', guest({ name: 'x'.repeat(51) }), 'Name must be at most 50 characters'],
    ['guests', guest({ linkedUserId: crypto.randomUUID() }), 'You can only link a guest to a friend'],
    ['ratings', rating({ rating: 0 }), 'Rating must be from 1 to 10'],
    ['ratings', rating({ rating: 11 }), 'Rating must be from 1 to 10'],
    ['ratings', rating({ rating: 7.5 }), 'Rating must be a whole number'],
    ['play_photos', photo({ width: 0 }), 'width must be positive'],
    ['play_photos', photo({ bytes: 3 * 1024 * 1024 + 1 }), 'Photos must be at most 3 MB'],
  ])('refuses a bad %s record', async (table, record, reason) => {
    const { token } = await registerUser();
    expect(await push(token, table, 'upsert', record)).toMatchObject({ status: 'rejected', reason });
  });

  it.each([
    ['plays', play()],
    ['guests', guest()],
    ['ratings', rating()],
    ['play_photos', photo()],
  ])("keeps %s to their owner", async (table, record) => {
    const [a, b] = [await registerUser(), await registerUser()];
    await push(a.token, table, 'upsert', record);
    expect(await push(b.token, table, 'upsert', record)).toMatchObject({ status: 'rejected', reason: 'Not yours' });
    expect(await pulled(b.token, table)).toEqual([]);
  });

  it('ignores uploaded in a pushed photo record', async () => {
    const { token } = await registerUser();
    await push(token, 'play_photos', 'upsert', { ...photo(), uploaded: 1 });
    expect((await pulled(token, 'play_photos'))[0]).toMatchObject({ uploaded: 0 });
  });
});
