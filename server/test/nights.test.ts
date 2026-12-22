import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { api, auth, registerUser } from './helpers.js';
import { type Person, type Rec, befriend, friends, links, me, play, player, post, pull, pushAll, shared } from './people.js';

const uuid = () => crypto.randomUUID();
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const night = (over: Rec = {}) => ({ id: uuid(), hostUserId: null, startedAt: ago(0), endedAt: null, ...over });
const at = (nightId: string, who: Person | null, over: Rec = {}) => ({
  id: uuid(), nightId, userId: who?.user.id ?? null, name: who?.user.username ?? 'Guest', sharesLists: null, ...over,
});
const brought = (nightId: string, bggId = 13, over: Rec = {}) => ({ id: uuid(), nightId, bggId, name: 'Catan', kind: 'base', ownerId: null, ...over });
const nights = async (who: Person) => (await (await api('/api/nights', auth(who.token))).json<{ nights: Rec[] }>()).nights;
const lists = async (who: Person, cursors: Record<string, number> = {}) =>
  (await (await post(who, '/api/friends/collections', { cursors })).json<{ friends: Record<string, Rec> }>()).friends;
const reasons = (results: { status: string; reason?: string }[]) => results.map((r) => r.reason ?? r.status);
const quiet = (id: string, hours: number) =>
  env.DB.prepare('UPDATE game_nights SET last_activity_at = ? WHERE id = ?').bind(ago(hours), id).run();

/** A starts a night with B and C there. A knows both; B and C don't know each other. */
async function table() {
  const [a, b, c] = [await registerUser(), await registerUser(), await registerUser()];
  await befriend(a, b);
  await befriend(a, c);
  const n = night({ hostUserId: a.user.id });
  const rows = { a: at(n.id, a), b: at(n.id, b), c: at(n.id, c) };
  const results = await pushAll(a, ['game_nights', n], ['night_people', rows.a], ['night_people', rows.b], ['night_people', rows.c]);
  expect(reasons(results)).toEqual(['ok', 'ok', 'ok', 'ok']);
  return { a, b, c, n, rows };
}

describe('game nights', () => {
  it('requires a login', async () => {
    expect((await api('/api/nights')).status).toBe(401);
  });

  it('shows a night whole to everyone there and to nobody else', async () => {
    const { a, b, n, rows } = await table();
    const [seen] = await nights(b);
    expect(seen).toMatchObject({ id: n.id, startedBy: a.user.id, hostUserId: a.user.id, endedAt: null, games: [], plays: [] });
    expect(seen!['people'].map((p: Rec) => p['id']).sort()).toEqual([rows.a.id, rows.b.id, rows.c.id].sort());
    expect(await nights(await registerUser())).toEqual([]);
    expect((await pull(b)).changes).not.toHaveProperty('game_nights');
  });

  it('keeps what two phones change at once, and one record for the same game', async () => {
    const { a, b, n } = await table();
    const same = brought(n.id, 1);
    await Promise.all([pushAll(a, ['night_games', brought(n.id, 2)], ['night_games', same]), pushAll(b, ['night_games', brought(n.id, 3)], ['night_games', same])]);
    expect((await nights(a))[0]!['games'].map((g: Rec) => g['bggId']).sort()).toEqual([1, 2, 3]);
    await pushAll(b, ['night_games', { id: same.id }, 'delete']);
    expect((await nights(a))[0]!['games']).toHaveLength(2);
  });

  it('refuses a stranger’s changes, and reading by guessing', async () => {
    const { a, n, rows } = await table();
    const x = await registerUser();
    const results = await pushAll(
      x, ['game_nights', { ...n, endedAt: ago(0) }], ['night_people', at(n.id, x)], ['night_games', brought(n.id)],
      ['night_people', { id: rows.b.id }, 'delete'],
    );
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect((await nights(a))[0]).toMatchObject({ endedAt: null, games: [] });
    expect((await nights(a))[0]!['people']).toHaveLength(3);
    expect(await nights(x)).toEqual([]);
  });

  it('lets someone add only their own friends, and guests', async () => {
    const { b, n } = await table();
    const [x, y] = [await registerUser(), await registerUser()];
    await befriend(b, y);
    expect(reasons(await pushAll(b, ['night_people', at(n.id, x)], ['night_people', at(n.id, y)], ['night_people', at(n.id, null, { name: 'Alex' })]))).toEqual([
      'You can only add your friends', 'ok', 'ok',
    ]);
    expect(await nights(y)).toHaveLength(1);
  });

  it('uses the account’s own username, whatever a phone sends', async () => {
    const { a, b, n, rows } = await table();
    await pushAll(a, ['night_people', { ...rows.b, name: 'Not Bo' }]);
    expect((await nights(a))[0]!['people'].find((p: Rec) => p['id'] === rows.b.id)['name']).toBe(b.user.username);
    expect(n.id).toBeTruthy();
  });

  it('takes the night from someone who leaves or is removed, for good until added again', async () => {
    const { a, b, c, n, rows } = await table();
    await pushAll(b, ['night_people', { id: rows.b.id }, 'delete']);
    await pushAll(a, ['night_people', { id: rows.c.id }, 'delete']);
    expect([await nights(b), await nights(c)]).toEqual([[], []]);
    expect((await pushAll(c, ['night_games', brought(n.id)], ['night_people', rows.c])).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    await pushAll(a, ['night_people', rows.c]);
    expect(await nights(c)).toHaveLength(1);
    // The starter is no different once they have left.
    await pushAll(a, ['night_people', { id: rows.a.id }, 'delete']);
    expect((await pushAll(a, ['night_people', rows.a]))[0]!.status).toBe('rejected');
  });

  it('never moves a record to another night, or turns one person into another', async () => {
    const { a, b, n, rows } = await table();
    const other = night();
    const game = brought(n.id);
    await pushAll(a, ['night_games', game], ['game_nights', other], ['night_people', at(other.id, a)]);
    const results = await pushAll(
      a, ['night_games', { ...game, nightId: other.id }], ['night_people', { ...rows.b, nightId: other.id }], ['night_people', { ...rows.c, userId: b.user.id }],
    );
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
  });

  it('holds at most 20 people', async () => {
    const { a, n } = await table();
    const guests = Array.from({ length: 18 }, (_, i): [string, Rec] => ['night_people', at(n.id, null, { name: `G${i}` })]);
    const results = await pushAll(a, ...guests);
    expect(results.filter((r) => r.status === 'ok')).toHaveLength(17);
  });

  it('refuses invalid records', async () => {
    const { a, n } = await table();
    const results = await pushAll(a, ['night_people', at(n.id, null, { name: ' ' })], ['night_games', brought(n.id, 0)], ['game_nights', { id: n.id }, 'delete']);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
  });
});

describe('ending a night', () => {
  it('ends for everyone, and a phone that didn’t know can’t reopen it', async () => {
    const { a, b, n } = await table();
    await pushAll(b, ['game_nights', { ...n, endedAt: ago(0) }]);
    expect(await nights(a)).toEqual([]);
    expect((await pushAll(a, ['game_nights', { ...n, hostUserId: b.user.id }]))[0]!.status).toBe('ok');
    expect(await nights(a)).toEqual([]);
  });

  it('ends by itself after 12 quiet hours, and a late change doesn’t bring it back', async () => {
    const { a, n } = await table();
    await quiet(n.id, 11.9);
    expect(await nights(a)).toHaveLength(1);
    await quiet(n.id, 12.1);
    expect(await nights(a)).toEqual([]);
    const late = play([me()], { nightId: n.id });
    expect(reasons(await pushAll(a, ['night_games', brought(n.id)], ['plays', late]))).toEqual(['ok', 'ok']);
    expect(await nights(a)).toEqual([]);
    expect((await pull(a)).changes['plays']).toMatchObject([{ id: late.id, nightId: n.id }]);
  });

  it('counts a play as something happening, but not one by a stranger', async () => {
    const { b, n } = await table();
    await quiet(n.id, 11);
    const x = await registerUser();
    const active = () => env.DB.prepare('SELECT last_activity_at AS t FROM game_nights WHERE id = ?').bind(n.id).first<string>('t');
    const before = await active();
    expect((await pushAll(x, ['plays', play([me()], { nightId: n.id })]))[0]!.status).toBe('ok');
    expect(await active()).toBe(before);
    await pushAll(b, ['plays', play([me()], { nightId: n.id, status: 'in_progress' })]);
    expect((await active())! > before!).toBe(true);
    expect((await nights(b))[0]!['plays']).toHaveLength(1);
  });

  it('is already over when a night started offline arrives the next day', async () => {
    const a = await registerUser();
    const n = night({ startedAt: ago(20) });
    expect(reasons(await pushAll(a, ['game_nights', n], ['night_people', at(n.id, a)]))).toEqual(['ok', 'ok']);
    expect(await nights(a)).toEqual([]);
  });

  it('is still open when a night started offline arrives the same evening', async () => {
    const a = await registerUser();
    const n = night({ startedAt: ago(4) });
    await pushAll(a, ['game_nights', n], ['night_people', at(n.id, a)], ['night_games', brought(n.id)], ['plays', play([me()], { nightId: n.id })]);
    expect((await nights(a))[0]).toMatchObject({ people: [{ userId: a.user.id }], games: [{ bggId: 13 }], plays: [{ gameName: 'Cascadia' }] });
  });
});

describe('plays at a night', () => {
  it('shows everyone there what is played, and scores only to the players', async () => {
    const { a, b, c, n } = await table();
    const record = play([me({ score: 31 }), player({ userId: b.user.id, score: 42 })], { nightId: n.id });
    await pushAll(a, ['plays', record]);
    const [seen] = await nights(c);
    expect(seen!['plays']).toEqual([
      { id: record.id, bggId: record.bggId, gameName: 'Cascadia', status: 'finished', userId: a.user.id, loggedBy: a.user.username },
    ]);
    expect([(await shared(b)).length, (await shared(c)).length]).toEqual([1, 0]);
  });

  it('accepts a play from an app version that knows no nights', async () => {
    const a = await registerUser();
    const record = play([me()]);
    expect(record).not.toHaveProperty('nightId');
    expect((await pushAll(a, ['plays', record]))[0]!.status).toBe('ok');
    expect((await pull(a)).changes['plays']![0]!['nightId']).toBeNull();
  });
});

describe('showing lists to people who aren’t friends', () => {
  const owned = (name = 'Root') => ({ id: uuid(), bggId: 237182, list: 'owned', name, kind: 'base' });
  const rating = (over: Rec = {}) => ({ id: uuid(), bggId: 13, rating: 8, ratedAt: ago(1), ...over });

  it('waits for a yes, which shows only that person’s', async () => {
    const { a, b, c, rows } = await table();
    await pushAll(b, ['collection_entries', owned()], ['ratings', rating()]);
    expect(await lists(c)).not.toHaveProperty(b.user.id);
    expect(await lists(a)).toHaveProperty(b.user.id);
    await pushAll(b, ['night_people', { ...rows.b, sharesLists: false }]);
    expect(await lists(c)).not.toHaveProperty(b.user.id);
    await pushAll(b, ['night_people', { ...rows.b, sharesLists: true }]);
    expect((await lists(c))[b.user.id]).toMatchObject({ changes: [{ name: 'Root' }], ratings: [{ bggId: 13, rating: 8 }] });
    expect(await lists(b)).not.toHaveProperty(c.user.id);
  });

  it('takes the answer from nobody else, and keeps it when someone adds the person again', async () => {
    const { a, b, c, rows } = await table();
    await pushAll(a, ['night_people', { ...rows.b, sharesLists: true }]);
    expect(await lists(c)).not.toHaveProperty(b.user.id);
    await pushAll(b, ['night_people', { ...rows.b, sharesLists: true }]);
    await pushAll(a, ['night_people', { ...rows.b, sharesLists: false }]);
    expect(await lists(c)).toHaveProperty(b.user.id);
    // A second record for the same person carries no answer either.
    await pushAll(a, ['night_people', { ...rows.c, id: uuid(), sharesLists: true }]);
    expect(await lists(b)).not.toHaveProperty(c.user.id);
  });

  it.each(['no', 'leaving', 'the reader leaving', 'the end', '12 quiet hours', 'being removed and added again'])('stops with %s', async (how) => {
    const { a, b, c, n, rows } = await table();
    await pushAll(b, ['night_people', { ...rows.b, sharesLists: true }]);
    expect(await lists(c)).toHaveProperty(b.user.id);
    if (how === 'no') await pushAll(b, ['night_people', { ...rows.b, sharesLists: false }]);
    else if (how === 'leaving') await pushAll(b, ['night_people', { id: rows.b.id }, 'delete']);
    else if (how === 'the reader leaving') await pushAll(c, ['night_people', { id: rows.c.id }, 'delete']);
    else if (how === 'the end') await pushAll(a, ['game_nights', { ...n, endedAt: ago(0) }]);
    else if (how === '12 quiet hours') await quiet(n.id, 13);
    else await pushAll(a, ['night_people', { id: rows.b.id }, 'delete'], ['night_people', rows.b]);
    expect(await lists(c)).not.toHaveProperty(b.user.id);
    expect(await lists(a)).toHaveProperty(b.user.id);
  });
});

describe('friends’ ratings', () => {
  it('sends changes and removals, and stops when the friendship ends', async () => {
    const [a, b] = await friends();
    const record = { id: uuid(), bggId: 13, rating: 7, ratedAt: ago(1) };
    await pushAll(b, ['ratings', record]);
    const first = (await lists(a))[b.user.id]!;
    expect(first['ratings']).toMatchObject([{ id: record.id, bggId: 13, rating: 7, deleted: false }]);
    await pushAll(b, ['ratings', { id: record.id }, 'delete']);
    expect((await lists(a, { [b.user.id]: first['cursor'] }))[b.user.id]!['ratings']).toMatchObject([{ id: record.id, deleted: true }]);
    await post(a, `/api/friends/${(await links(a))[0]!['id']}`, {}, 'DELETE');
    expect(await lists(a)).toEqual({});
  });

  it('pages over 500 list and rating changes without losing any', async () => {
    const [a, b] = await friends();
    const all = Array.from({ length: 520 }, (_, i): [string, Rec] =>
      i % 2
        ? ['ratings', { id: uuid(), bggId: i + 1, rating: 5, ratedAt: ago(1) }]
        : ['collection_entries', { id: uuid(), bggId: i + 1, list: 'owned', name: `G${i}`, kind: 'base' }],
    );
    for (let i = 0; i < all.length; i += 100) await pushAll(b, ...all.slice(i, i + 100));
    const first = (await lists(a))[b.user.id]!;
    expect(first['hasMore']).toBe(true);
    const second = (await lists(a, { [b.user.id]: first['cursor'] }))[b.user.id]!;
    expect(second['hasMore']).toBe(false);
    const ids = [first, second].flatMap((page) => [...page['changes'], ...page['ratings']]).map((r: Rec) => r['id']);
    expect(new Set(ids).size).toBe(520);
  });
});
