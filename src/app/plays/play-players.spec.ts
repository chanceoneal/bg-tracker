import { Play, PlayPlayer } from './play.types';
import { MAX_PLAYERS, addPlayer, hasEntries, removePlayer } from './play-players';

const player = (id: string, over: Partial<PlayPlayer> = {}): PlayPlayer => ({
  id, userId: null, guestId: `g-${id}`, isMe: false, name: id, score: null, team: null, won: false, ...over,
});
const play = (over: Partial<Play> = {}): Play => ({
  id: 'p', status: 'in_progress', bggId: 1, placeholderId: null, gameName: 'Root', playedOn: '2026-12-27',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null,
  players: [player('ann'), player('bo')], notes: null, updatedAt: '2026-12-27T19:00:00.000Z', ...over,
});
const cy = { userId: null, guestId: 'g-cy', isMe: false, name: 'Cy' };

describe('play players', () => {
  it('adds someone once, up to the most a play can have', () => {
    const added = addPlayer(play(), cy);
    expect(added.players.at(-1)).toMatchObject({ name: 'Cy', score: null, team: null, won: false });
    expect(addPlayer(added, cy)).toBe(added);
    const full = play({ players: Array.from({ length: MAX_PLAYERS }, (_, i) => player(`${i}`)) });
    expect(addPlayer(full, cy)).toBe(full);
  });

  it('gives a new player the co-op result already chosen, as the server requires', () => {
    expect(addPlayer(play({ scoring: 'coop', coopResult: 'won' }), cy).players.at(-1)!.won).toBe(true);
    expect(addPlayer(play({ scoring: 'coop', coopResult: 'lost' }), cy).players.at(-1)!.won).toBe(false);
  });

  it('puts a new player on an existing team, with its result', () => {
    const teams = play({ scoring: 'teams', players: [player('ann', { team: 'Foxes', won: true }), player('bo', { team: 'Birds' })] });
    expect(addPlayer(teams, cy).players.at(-1)).toMatchObject({ team: 'Foxes', won: true });
  });

  it('removes a player with their scoresheet values, but never the last one', () => {
    const p = play({ sheet: { rows: [], rounds: 1, off: [], values: { ann: { r: [3] }, bo: { r: [null] } } } });
    expect(hasEntries(p, 'ann')).toBe(true);
    expect(hasEntries(p, 'bo')).toBe(false);
    const left = removePlayer(p, 'ann');
    expect(left.players.map(x => x.id)).toEqual(['bo']);
    expect(left.sheet!.values).toEqual({ bo: { r: [null] } });
    expect(removePlayer(left, 'bo')).toBe(left);
  });
});
