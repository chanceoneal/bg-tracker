import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { api, auth, jsonPost, registerUser } from './helpers.js';

type Person = Awaited<ReturnType<typeof registerUser>>;
type Rec = Record<string, any>;

function post(who: Person | null, path: string, body: unknown = {}, method = 'POST'): Promise<Response> {
  const init = jsonPost(body);
  return api(path, { ...init, method, headers: { ...init.headers, ...(who ? { Authorization: `Bearer ${who.token}` } : {}) } });
}

async function pushAll(who: Person, ...changes: [table: string, record: Rec, op?: 'upsert' | 'delete'][]) {
  const mutations = changes.map(([table, record, op = 'upsert']) => ({ mutationId: crypto.randomUUID(), table, op, record }));
  const res = await post(who, '/api/sync/push', { mutations });
  expect(res.status).toBe(200);
  return (await res.json<{ results: { status: string; reason?: string }[] }>()).results;
}

async function pull(who: Person, since = 0) {
  const res = await api(`/api/sync/pull?since=${since}`, auth(who.token));
  return res.json<{ changes: Record<string, Rec[]>; cursor: number; hasMore: boolean }>();
}

const links = async (who: Person) => (await pull(who)).changes['friend_links']!.filter((l) => !l['deleted']);
const shared = async (who: Person) => (await pull(who)).changes['shared_plays']!.filter((p) => !p['deleted']);

async function befriend(a: Person, b: Person) {
  expect((await post(a, '/api/friends/requests', { username: b.user.username })).status).toBe(204);
  const [link] = (await links(b)).filter((l) => l['friendId'] === a.user.id);
  expect((await post(b, `/api/friends/requests/${link!['id']}/accept`)).status).toBe(204);
}

async function friends(): Promise<[Person, Person]> {
  const pair: [Person, Person] = [await registerUser(), await registerUser()];
  await befriend(...pair);
  return pair;
}

const player = (over: Rec = {}) => ({
  id: crypto.randomUUID(), userId: null, guestId: null, isMe: false, name: 'Someone', score: null, team: null, won: false, ...over,
});
const me = (over: Rec = {}) => player({ isMe: true, name: 'Me', ...over });
const play = (players: Rec[], over: Rec = {}) => ({
  id: crypto.randomUUID(), status: 'finished', bggId: 295947, placeholderId: null, gameName: 'Cascadia', playedOn: '2026-12-21',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null, players, notes: null, ...over,
});
const photo = (playId: string) => ({ id: crypto.randomUUID(), playId, width: 10, height: 10, bytes: 4, takenAt: '2026-12-21T20:00:00.000Z' });
const upload = (who: Person, id: string) =>
  api(`/api/photos/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${who.token}` }, body: new Uint8Array([0xff, 0xd8, 0xff, 1]) });

describe('friend requests', () => {
  it('shows a request to both, and makes them friends once accepted', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    await post(a, '/api/friends/requests', { username: ` ${b.user.username.toUpperCase()} ` });
    expect(await links(a)).toMatchObject([{ friendId: b.user.id, friendName: b.user.username, status: 'outgoing' }]);
    const [incoming] = await links(b);
    expect(incoming).toMatchObject({ friendId: a.user.id, friendName: a.user.username, status: 'incoming' });
    expect((await post(b, `/api/friends/requests/${incoming!['id']}/accept`)).status).toBe(204);
    expect((await links(a))[0]!['status']).toBe('friends');
    expect((await links(b))[0]!['status']).toBe('friends');
  });

  it('makes two people who ask each other friends', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    await post(a, '/api/friends/requests', { username: b.user.username });
    expect((await post(b, '/api/friends/requests', { username: a.user.username })).status).toBe(204);
    expect((await links(a))[0]!['status']).toBe('friends');
  });

  it('refuses unknown names, oneself, and asking twice', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const ask = async (username: string) => (await post(a, '/api/friends/requests', { username })).status;
    expect(await ask('nobody-at-all')).toBe(404);
    expect(await ask(a.user.username)).toBe(400);
    expect(await ask(b.user.username)).toBe(204);
    expect(await ask(b.user.username)).toBe(409);
  });

  it('lets only the person asked accept', async () => {
    const [a, b, c] = [await registerUser(), await registerUser(), await registerUser()];
    await post(a, '/api/friends/requests', { username: b.user.username });
    const [outgoing] = await links(a);
    const [incoming] = await links(b);
    expect((await post(a, `/api/friends/requests/${outgoing!['id']}/accept`)).status).toBe(404);
    expect((await post(a, `/api/friends/requests/${incoming!['id']}/accept`)).status).toBe(404);
    expect((await post(c, `/api/friends/requests/${incoming!['id']}/accept`)).status).toBe(404);
    expect((await links(b))[0]!['status']).toBe('incoming');
  });

  it('declines, cancels and removes for both, and allows asking again', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const ask = () => post(a, '/api/friends/requests', { username: b.user.username });
    await ask();
    await post(b, `/api/friends/requests/${(await links(b))[0]!['id']}/decline`);
    expect([await links(a), await links(b)]).toEqual([[], []]);
    expect((await ask()).status).toBe(204);
    await post(a, `/api/friends/requests/${(await links(a))[0]!['id']}/decline`);
    expect(await links(b)).toEqual([]);
    await befriend(a, b);
    expect((await post(b, `/api/friends/${(await links(b))[0]!['id']}`, {}, 'DELETE')).status).toBe(204);
    expect([await links(a), await links(b)]).toEqual([[], []]);
  });

  it('refuses friendships pushed by a device', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const [result] = await pushAll(a, ['friend_links', { id: crypto.randomUUID(), friendId: b.user.id, status: 'friends' }]);
    expect(result!.status).toBe('rejected');
    expect(await links(a)).toEqual([]);
  });

  it('requires a login', async () => {
    expect((await post(null, '/api/friends/requests', { username: 'x' })).status).toBe(401);
    expect((await post(null, '/api/friends/collections', { cursors: {} })).status).toBe(401);
    expect((await post(null, '/api/invites', { renew: false })).status).toBe(401);
  });
});

describe('invite links', () => {
  const invite = async (who: Person, renew = false) => (await (await post(who, '/api/invites', { renew })).json<{ token: string }>()).token;

  it('shows who it is from without a login, and changes nothing until accepted', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const token = await invite(a);
    const res = await api(`/api/invites/${token}`);
    expect(await res.json()).toEqual({ username: a.user.username });
    expect(await links(a)).toEqual([]);
    expect((await post(b, `/api/invites/${token}/accept`)).status).toBe(204);
    expect((await links(a))[0]).toMatchObject({ friendId: b.user.id, status: 'friends' });
    expect((await post(b, `/api/invites/${token}/accept`)).status).toBe(204);
    expect(await links(b)).toHaveLength(1);
  });

  it('settles a request that was open', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    await post(a, '/api/friends/requests', { username: b.user.username });
    await post(b, `/api/invites/${await invite(a)}/accept`);
    expect((await links(a)).map((l) => l['status'])).toEqual(['friends']);
  });

  it('keeps one link, which a new one ends', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const first = await invite(a);
    expect(await invite(a)).toBe(first);
    const second = await invite(a, true);
    expect(second).not.toBe(first);
    expect((await post(b, `/api/invites/${first}/accept`)).status).toBe(404);
    expect((await api(`/api/invites/${first}`)).status).toBe(404);
  });

  it('refuses an expired link and one’s own', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const token = await invite(a);
    expect((await post(a, `/api/invites/${token}/accept`)).status).toBe(400);
    await env.DB.prepare('UPDATE invites SET expires_at = ? WHERE token = ?').bind('2026-01-01T00:00:00.000Z', token).run();
    expect((await post(b, `/api/invites/${token}/accept`)).status).toBe(404);
    expect(await invite(a)).not.toBe(token);
  });
});

describe('sharing plays', () => {
  it('sends a finished play to a friend in it, without the logger’s private parts', async () => {
    const [a, b] = await friends();
    const [mine, theirs, guest] = [me({ score: 3 }), player({ userId: b.user.id, name: 'B', score: 5, won: true }), player({ guestId: crypto.randomUUID() })];
    const record = play([mine, theirs, guest], { notes: 'secret' });
    await pushAll(a, ['plays', record]);
    const [got] = await shared(b);
    expect(got).toMatchObject({ id: record.id, userId: a.user.id, loggedBy: a.user.username, gameName: 'Cascadia', photos: [] });
    expect(got!['players']).toEqual([
      { ...mine, isMe: false, userId: a.user.id },
      { ...theirs, isMe: true },
      { ...guest, guestId: null },
    ]);
    expect(JSON.stringify(got)).not.toContain('secret');
    expect(got).not.toHaveProperty('placeholderId');
    expect((await pull(b)).changes['plays']).toEqual([]);
  });

  it('keeps a play that names someone who isn’t a friend, and shares it once they are', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    const [result] = await pushAll(a, ['plays', play([me(), player({ userId: b.user.id })])]);
    expect(result!.status).toBe('ok');
    expect(await shared(b)).toEqual([]);
    await befriend(a, b);
    expect(await shared(b)).toHaveLength(1);
  });

  it('waits until a play is finished', async () => {
    const [a, b] = await friends();
    const record = play([me(), player({ userId: b.user.id })], { status: 'in_progress' });
    await pushAll(a, ['plays', record]);
    expect(await shared(b)).toEqual([]);
    await pushAll(a, ['plays', { ...record, status: 'finished' }]);
    expect(await shared(b)).toHaveLength(1);
  });

  it.each(['the player is removed', 'the play is deleted', 'the play is reopened'])('takes it back when %s', async (how) => {
    const [a, b] = await friends();
    const record = play([me(), player({ userId: b.user.id })]);
    await pushAll(a, ['plays', record]);
    const { cursor } = await pull(b);
    if (how.includes('removed')) await pushAll(a, ['plays', { ...record, players: [me()] }]);
    else if (how.includes('deleted')) await pushAll(a, ['plays', { id: record.id }, 'delete']);
    else await pushAll(a, ['plays', { ...record, status: 'in_progress' }]);
    const [gone] = (await pull(b, cursor)).changes['shared_plays']!;
    expect(gone).toMatchObject({ id: record.id, deleted: true });
    expect(gone).not.toHaveProperty('players');
  });

  it('sends changes of a play already shared, even after the friendship ends, but no new ones', async () => {
    const [a, b] = await friends();
    const record = play([me(), player({ userId: b.user.id })]);
    await pushAll(a, ['plays', record]);
    await post(a, `/api/friends/${(await links(a))[0]!['id']}`, {}, 'DELETE');
    await pushAll(a, ['plays', { ...record, gameName: 'Renamed' }], ['plays', play([me(), player({ userId: b.user.id })])]);
    expect((await shared(b)).map((p) => p['gameName'])).toEqual(['Renamed']);
  });

  it('accepts players from an app version that knows no friends', async () => {
    const a = await registerUser();
    const { userId: _, ...old } = me();
    expect((await pushAll(a, ['plays', play([old])]))[0]!.status).toBe('ok');
  });

  it('refuses a friend who is also a guest, or in a play twice', async () => {
    const [a, b] = await friends();
    const twice = play([player({ userId: b.user.id }), player({ userId: b.user.id })]);
    const both = play([player({ userId: b.user.id, guestId: crypto.randomUUID() })]);
    expect((await pushAll(a, ['plays', twice], ['plays', both])).map((r) => r.status)).toEqual(['rejected', 'rejected']);
  });

  it('shares photos with viewers only', async () => {
    const [a, b] = await friends();
    const c = await registerUser();
    const record = play([me(), player({ userId: b.user.id })]);
    const picture = photo(record.id);
    await pushAll(a, ['plays', record], ['play_photos', picture]);
    expect((await shared(b))[0]!['photos']).toMatchObject([{ id: picture.id, uploaded: 0 }]);
    await upload(a, picture.id);
    expect((await shared(b))[0]!['photos']).toMatchObject([{ id: picture.id, uploaded: 1 }]);
    const status = async (who: Person) => (await api(`/api/photos/${picture.id}`, auth(who.token))).status;
    expect([await status(a), await status(b), await status(c)]).toEqual([200, 200, 404]);
    expect((await upload(b, picture.id)).status).toBe(404);
    await pushAll(a, ['plays', { ...record, players: [me()] }]);
    expect(await status(b)).toBe(404);
  });

  it('ignores a photo record someone attaches to another person’s play', async () => {
    const [a, b] = await friends();
    const record = play([me(), player({ userId: b.user.id })]);
    await pushAll(a, ['plays', record]);
    await pushAll(b, ['play_photos', photo(record.id)]);
    expect((await shared(b))[0]!['photos']).toEqual([]);
  });
});

describe('linking a guest', () => {
  const guest = (linkedUserId: string | null = null) => ({ id: crypto.randomUUID(), name: 'Sam', linkedUserId });

  it('brings the guest’s plays to the friend, and undoing takes them away', async () => {
    const [a, b] = await friends();
    const sam = guest();
    await pushAll(a, ['guests', sam], ['plays', play([me(), player({ guestId: sam.id, name: 'Sam' })])]);
    expect(await shared(b)).toEqual([]);
    await pushAll(a, ['guests', { ...sam, linkedUserId: b.user.id }]);
    expect((await shared(b))[0]!['players'][1]).toMatchObject({ isMe: true, name: 'Sam', userId: b.user.id });
    await pushAll(a, ['guests', sam]);
    expect(await shared(b)).toEqual([]);
  });

  it('refuses someone who isn’t a friend, but keeps an old link when renaming', async () => {
    const [a, b] = await friends();
    const c = await registerUser();
    expect(await pushAll(a, ['guests', guest(c.user.id)])).toMatchObject([{ reason: 'You can only link a guest to a friend' }]);
    const sam = guest(b.user.id);
    await pushAll(a, ['guests', sam]);
    await post(a, `/api/friends/${(await links(a))[0]!['id']}`, {}, 'DELETE');
    expect((await pushAll(a, ['guests', { ...sam, name: 'Samuel' }]))[0]!.status).toBe('ok');
  });

  it('works when a play comes before its guest’s link in one push', async () => {
    const [a, b] = await friends();
    const sam = guest(b.user.id);
    await pushAll(a, ['plays', play([me(), player({ guestId: sam.id })])], ['guests', sam]);
    expect(await shared(b)).toHaveLength(1);
  });

  it('counts a friend also present as a guest as themselves', async () => {
    const [a, b] = await friends();
    const sam = guest(b.user.id);
    const direct = player({ userId: b.user.id, name: 'Direct' });
    await pushAll(a, ['guests', sam], ['plays', play([player({ guestId: sam.id }), direct])]);
    const [got] = await shared(b);
    expect(got!['players'].filter((p: Rec) => p['isMe'])).toMatchObject([{ id: direct.id }]);
  });

  it('delivers every play when there are more than fit in one page', async () => {
    const [a, b] = await friends();
    const sam = guest();
    const plays = Array.from({ length: 520 }, () => play([me(), player({ guestId: sam.id })]));
    for (let i = 0; i < plays.length; i += 100) {
      await pushAll(a, ...plays.slice(i, i + 100).map((p): [string, Rec] => ['plays', p]));
    }
    await pushAll(a, ['guests', { ...sam, linkedUserId: b.user.id }]);
    const seen = new Set<string>();
    let page = { cursor: 0, hasMore: true };
    while (page.hasMore) {
      const next = await pull(b, page.cursor);
      for (const p of next.changes['shared_plays']!) seen.add(p['id']);
      page = next;
    }
    expect(seen.size).toBe(520);
  });
});

describe('choosing one of two copies', () => {
  const replace = (who: Person, id: string, other: string) => post(who, `/api/plays/${id}/replace-with/${other}`);

  async function twoCopies() {
    const [a, b] = await friends();
    const ofA = play([me(), player({ userId: b.user.id })]);
    const ofB = play([me(), player({ userId: a.user.id })]);
    await pushAll(a, ['plays', ofA], ['play_photos', photo(ofA.id)], ['play_photos', photo(ofA.id)]);
    await pushAll(b, ['plays', ofB]);
    return { a, b, ofA, ofB };
  }

  it('deletes the user’s own copy with its photos', async () => {
    const { a, b, ofA, ofB } = await twoCopies();
    expect((await replace(a, ofA.id, ofB.id)).status).toBe(204);
    const { changes } = await pull(a);
    expect(changes['plays']).toMatchObject([{ id: ofA.id, deleted: true }]);
    const photos = changes['play_photos']!;
    expect(photos.map((p) => p['deleted'])).toEqual([true, true]);
    expect(new Set(photos.map((p) => p['updatedSeq'])).size).toBe(2);
    expect((await shared(a)).map((p) => p['id'])).toEqual([ofB.id]);
    expect(await shared(b)).toEqual([]);
  });

  it('keeps one copy when both choose the other’s at once', async () => {
    const { a, b, ofA, ofB } = await twoCopies();
    const statuses = await Promise.all([replace(a, ofA.id, ofB.id), replace(b, ofB.id, ofA.id)]);
    expect(statuses.map((r) => r.status).sort()).toEqual([204, 409]);
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM plays WHERE deleted = 0 AND id IN (?, ?)').bind(ofA.id, ofB.id).first('n');
    expect(left).toBe(1);
  });

  it('refuses a copy the user can’t see, of another game, or someone else’s play', async () => {
    const { a, b, ofA, ofB } = await twoCopies();
    const hidden = play([me()]);
    const other = play([me(), player({ userId: a.user.id })], { bggId: 13 });
    await pushAll(b, ['plays', hidden], ['plays', other]);
    expect((await replace(a, ofA.id, hidden.id)).status).toBe(409);
    expect((await replace(a, ofA.id, other.id)).status).toBe(409);
    expect((await replace(a, ofB.id, ofA.id)).status).toBe(409);
    expect((await pull(a)).changes['plays']).toMatchObject([{ deleted: false }]);
  });
});

describe('friends’ collections', () => {
  const entry = (name: string) => ({ id: crypto.randomUUID(), bggId: 13, list: 'owned', name, kind: 'base' });
  const get = async (who: Person, cursors: Record<string, number> = {}) =>
    (await (await post(who, '/api/friends/collections', { cursors })).json<{ friends: Record<string, { changes: Rec[]; cursor: number; hasMore: boolean }> }>()).friends;

  it('sends a friend everything, then only what changed, and strangers nothing', async () => {
    const [a, b] = await friends();
    const c = await registerUser();
    const catan = entry('Catan');
    await pushAll(b, ['collection_entries', catan]);
    const first = (await get(a))[b.user.id]!;
    expect(first).toMatchObject({ changes: [{ id: catan.id, name: 'Catan', deleted: false }], hasMore: false });
    await pushAll(b, ['collection_entries', { id: catan.id }, 'delete']);
    expect((await get(a, { [b.user.id]: first.cursor }))[b.user.id]!.changes).toMatchObject([{ id: catan.id, deleted: true }]);
    expect(await get(c, { [b.user.id]: 0 })).toEqual({});
  });

  it('pages over 500 entries without losing any', async () => {
    const [a, b] = await friends();
    const all = Array.from({ length: 510 }, (_, i) => entry(`Game ${i}`));
    for (let i = 0; i < all.length; i += 100) {
      await pushAll(b, ...all.slice(i, i + 100).map((e): [string, Rec] => ['collection_entries', e]));
    }
    const first = (await get(a))[b.user.id]!;
    expect(first).toMatchObject({ hasMore: true });
    const second = (await get(a, { [b.user.id]: first.cursor }))[b.user.id]!;
    expect(second.hasMore).toBe(false);
    expect(new Set([...first.changes, ...second.changes].map((e) => e['id'])).size).toBe(510);
  });

  it('stops when the friendship ends', async () => {
    const [a, b] = await friends();
    await post(b, `/api/friends/${(await links(b))[0]!['id']}`, {}, 'DELETE');
    expect(await get(a)).toEqual({});
  });
});

describe('play marks', () => {
  it('syncs to their owner only', async () => {
    const [a, b] = await friends();
    const mark = { id: crypto.randomUUID(), kind: 'hidden', playId: crypto.randomUUID(), otherPlayId: null };
    expect((await pushAll(a, ['play_marks', mark]))[0]!.status).toBe('ok');
    expect((await pull(a)).changes['play_marks']).toMatchObject([mark]);
    expect((await pull(b)).changes['play_marks']).toEqual([]);
    expect((await pushAll(a, ['play_marks', { ...mark, kind: 'not_duplicate' }]))[0]!.status).toBe('rejected');
  });
});
