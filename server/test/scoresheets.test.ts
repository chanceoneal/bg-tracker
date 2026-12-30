import { describe, expect, it } from 'vitest';
import { api, auth, registerUser } from './helpers.js';
import { type Person, type Rec, befriend, friends, links, me, play, player, post, pull, pushAll, shared } from './people.js';

const uuid = () => crypto.randomUUID();
const row = (over: Rec = {}) => ({
  id: uuid().slice(0, 8), name: 'Birds', kind: 'number', perRound: false, optional: false, points: null, options: [], lowestWins: false, ...over,
});
const sheet = (over: Rec = {}) => ({ id: uuid(), bggId: 266192, placeholderId: null, scoring: 'highest', rows: [row()], ...over });
const option = (label: string, points: number) => ({ id: label, label, points });
const sheets = async (who: Person) => (await pull(who)).changes['scoresheets']!;
const offered = async (who: Person, bggId = 266192) =>
  (await (await api(`/api/friends/scoresheets/${bggId}`, auth(who.token))).json<{ sheets: Rec[] }>()).sheets;
const withSheet = (players: Rec[], sheetOver: Rec = {}): Rec => play(players, { sheet: { ...filled(players), ...sheetOver } });
const filled = (players: Rec[], r = row()) => ({
  rows: [r], rounds: 1, off: [], values: Object.fromEntries(players.map((p, i) => [p['id'], { [r.id]: [i + 1] }])),
});

describe('scoresheets', () => {
  it('stores every kind of row and returns it', async () => {
    const a = await registerUser();
    const record = sheet({
      rows: [
        row({ perRound: true }),
        row({ kind: 'count', points: -1.5 }),
        row({ kind: 'choice', options: [option('No', 0), option('Yes', 2)], optional: true }),
        row({ kind: 'tiebreak', lowestWins: true }),
      ],
    });
    expect((await pushAll(a, ['scoresheets', record]))[0]).toMatchObject({ status: 'ok' });
    expect((await sheets(a))[0]).toMatchObject(record);
  });

  it('stores links between rows, and rounds that a push without them keeps', async () => {
    const a = await registerUser();
    const flood = row({ name: 'Flood' });
    const record: Rec = sheet({ rounds: 3, rows: [flood, row({ name: 'Nile', needs: { rowId: flood.id, atLeast: 1, options: [] } })] });
    await pushAll(a, ['scoresheets', record]);
    expect((await sheets(a))[0]).toMatchObject(record);
    const { rounds: _, ...old } = record;
    expect((await pushAll(a, ['scoresheets', { ...old, scoring: 'lowest' }]))[0]).toMatchObject({ status: 'ok' });
    expect((await sheets(a))[0]).toMatchObject({ scoring: 'lowest', rounds: 3 });
  });

  it.each([
    ['no rows', { rows: [] }],
    ['too many rows', { rows: Array.from({ length: 31 }, () => row()) }],
    ['two rows with one id', { rows: [row({ id: 'x' }), row({ id: 'x' })] }],
    ['a nameless row', { rows: [row({ name: ' ' })] }],
    ['a count without points', { rows: [row({ kind: 'count' })] }],
    ['a choice with one option', { rows: [row({ kind: 'choice', options: [option('Yes', 2)] })] }],
    ['a tie-breaker per round', { rows: [row({ kind: 'tiebreak', perRound: true })] }],
    ['both a game and a placeholder', { placeholderId: uuid() }],
    ['neither', { bggId: null }],
    ['too many rounds', { rounds: 31 }],
    ['no rounds', { rounds: 0 }],
    ['no scoring', { scoring: 'none' }],
  ])('refuses %s', async (_, over) => {
    const a = await registerUser();
    expect((await pushAll(a, ['scoresheets', sheet(over)]))[0]!.status).toBe('rejected');
  });

  it('refuses to write over someone else’s', async () => {
    const [a, b] = await friends();
    const record = sheet();
    await pushAll(a, ['scoresheets', record]);
    expect((await pushAll(b, ['scoresheets', record]))[0]).toMatchObject({ status: 'rejected', reason: 'Not yours' });
    expect(await sheets(b)).toEqual([]);
  });
});

describe('a play’s scoresheet', () => {
  it('is kept by a push that leaves it out, and cleared by null', async () => {
    const a = await registerUser();
    const players = [me({ score: 1 })];
    const record = withSheet(players);
    const stored = async () => (await pull(a)).changes['plays']![0]!;
    await pushAll(a, ['plays', record]);
    expect((await stored())['sheet']).toEqual(record['sheet']);

    const { sheet: _, ...old } = record;
    await pushAll(a, ['plays', { ...old, gameName: 'Renamed' }]);
    expect(await stored()).toMatchObject({ gameName: 'Renamed', sheet: record['sheet'] });

    await pushAll(a, ['plays', { ...record, sheet: null }]);
    expect((await stored())['sheet']).toBeNull();
  });

  it('is accepted when it doesn’t add up, without values for people and rows that aren’t there', async () => {
    const a = await registerUser();
    const players = [me({ score: 99 })];
    const full = filled(players);
    const stray = { ...full, values: { ...full.values, [uuid()]: { x: [5] }, [players[0]!.id]: { [full.rows[0]!.id]: [1], gone: [4] } } };
    expect((await pushAll(a, ['plays', play(players, { sheet: stray })]))[0]!.status).toBe('ok');
    expect((await pull(a)).changes['plays']![0]!['sheet']).toEqual(full);
  });

  it.each([
    ['31 rounds', { rounds: 31 }],
    ['no rows', { rows: [] }],
    ['too many values', { values: { x: { y: Array(31).fill(1) } } }],
  ])('is refused with %s', async (_, over) => {
    const a = await registerUser();
    const players = [me()];
    expect((await pushAll(a, ['plays', withSheet(players, over)]))[0]!.status).toBe('rejected');
  });

  it('reaches the friends in the play', async () => {
    const [a, b] = await friends();
    const players = [me(), player({ userId: b.user.id })];
    const record = withSheet(players);
    await pushAll(a, ['plays', record]);
    expect((await shared(b))[0]!['sheet']).toEqual(record['sheet']);
  });
});

describe('turn timers and rounds', () => {
  const turnsOf = (id: string, over: Rec = {}) => ({
    order: [id], limits: { [id]: 90 }, limitPer: 'game', admin: true, player: id, clock: 'admin',
    since: '2026-12-30T19:00:00.000Z', turnSpent: 500, spent: { [id]: 1500 }, adminSpent: 0, ...over,
  });

  it('are kept by a push that leaves them out, cleared by null, and stay with the logger', async () => {
    const [a, b] = await friends();
    const mine = me();
    const record: Rec = play([mine, player({ userId: b.user.id })], { turns: turnsOf(mine.id), round: { number: 2, over: true } });
    const stored = async () => (await pull(a)).changes['plays']![0]!;
    expect((await pushAll(a, ['plays', record]))[0]!.status).toBe('ok');
    expect(await stored()).toMatchObject({ turns: record['turns'], round: record['round'] });
    const theirs = (await shared(b))[0]!;
    expect(theirs).not.toHaveProperty('turns');
    expect(theirs).not.toHaveProperty('round');

    const { turns: _, round: __, ...old } = record;
    await pushAll(a, ['plays', old]);
    expect(await stored()).toMatchObject({ turns: record['turns'], round: record['round'] });
    await pushAll(a, ['plays', { ...record, turns: null, round: null }]);
    expect(await stored()).toMatchObject({ turns: null, round: null });
  });

  it('are refused with times that make no sense', async () => {
    const a = await registerUser();
    const mine = me();
    expect((await pushAll(a, ['plays', play([mine], { turns: turnsOf(mine.id, { adminSpent: -1 }) })]))[0]!.status).toBe('rejected');
    expect((await pushAll(a, ['plays', play([mine], { round: { number: 0, over: false } })]))[0]!.status).toBe('rejected');
  });
});

describe('friends’ scoresheets', () => {
  it('requires a login and a game', async () => {
    expect((await api('/api/friends/scoresheets/1')).status).toBe(401);
    const a = await registerUser();
    expect((await api('/api/friends/scoresheets/x', auth(a.token))).status).toBe(400);
  });

  it('offers a friend’s, until it is deleted or the friendship ends', async () => {
    const [a, b] = await friends();
    const record = sheet();
    await pushAll(a, ['scoresheets', record], ['scoresheets', sheet({ bggId: null, placeholderId: uuid() })]);
    expect(await offered(b)).toEqual([{ friendId: a.user.id, friendName: a.user.username, scoring: 'highest', rows: record.rows, rounds: null }]);
    expect(await offered(b, 13)).toEqual([]);
    expect(await offered(a)).toEqual([]);

    await pushAll(a, ['scoresheets', { id: record.id }, 'delete']);
    expect(await offered(b)).toEqual([]);
    await pushAll(a, ['scoresheets', record]);
    expect(await offered(b)).toHaveLength(1);
    expect((await post(b, `/api/friends/${(await links(b))[0]!['id']}`, {}, 'DELETE')).status).toBe(204);
    expect(await offered(b)).toEqual([]);
  });

  it('leaves out people at a game night who show their games but aren’t friends', async () => {
    const [a, b, c] = [await registerUser(), await registerUser(), await registerUser()];
    await befriend(a, b);
    await befriend(a, c);
    const nightId = uuid();
    const at = (who: Person) => ({ id: uuid(), nightId, userId: who.user.id, name: who.user.username, sharesLists: null });
    const rowB = at(b);
    await pushAll(
      a,
      ['game_nights', { id: nightId, hostUserId: null, startedAt: new Date().toISOString(), endedAt: null }],
      ['night_people', at(a)], ['night_people', rowB], ['night_people', at(c)],
    );
    await pushAll(b, ['night_people', { ...rowB, sharesLists: true }], ['scoresheets', sheet()]);
    const lists = await (await post(c, '/api/friends/collections', { cursors: {} })).json<{ friends: Rec }>();
    expect(Object.keys(lists.friends)).toContain(b.user.id);
    expect(await offered(c)).toEqual([]);
    expect(await offered(a)).toHaveLength(1);
  });
});
