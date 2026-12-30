import { Play, PlayPlayer, TurnTimers } from './play.types';
import { removePlayer } from './play-players';
import { finish, formatSigned, gameSeconds, pause, resume, setClock, startGame, turnOrder } from './play-times';
import {
  addTurnTimers, adminSeconds, endRound, endTurn, movePlayer, playerClock, reopenRound, setAdmin, setLimit, setLimitPer, startNextRound, switchTo, switchToAdmin,
} from './play-turns';
import { newRow } from './scoresheet';

/** `seconds` after the start of the evening. */
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 30, 19, 0, seconds));
const player = (id: string): PlayPlayer => ({ id, userId: null, guestId: null, isMe: false, name: id, score: null, team: null, won: false });
const play = (over: Partial<Play> = {}): Play => ({
  id: 'p', status: 'in_progress', bggId: 1, placeholderId: null, gameName: 'Brass', playedOn: '2026-12-30',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null,
  players: ['ann', 'bo', 'cy'].map(player), notes: null, createdAt: at(0).toISOString(), updatedAt: at(0).toISOString(), ...over,
});
const started = () => startGame(addTurnTimers(play()), at(0));
const spent = (p: Play, seconds: number) => p.players.map(x => playerClock(p, x.id, at(seconds)).total);

describe('turn timers', () => {
  it('start with the first player and go round', () => {
    let p = started();
    p = endTurn(p, at(10));
    p = endTurn(p, at(30));
    p = endTurn(p, at(35));
    expect(p.turns!.player).toBe('ann');
    expect(spent(p, 42)).toEqual([17, 20, 5]);
    expect(gameSeconds(p, at(42))).toBe(42);
  });

  it('count down from a limit into the negatives', () => {
    const p = setLimit(started(), 'ann', 60);
    expect(playerClock(p, 'ann', at(60))).toMatchObject({ shown: 0, countsDown: true, over: false });
    expect(playerClock(p, 'ann', at(72))).toMatchObject({ shown: -12, over: true, total: 72 });
    expect(formatSigned(-12)).toBe('−0:12');
    expect(playerClock(p, 'bo', at(72))).toMatchObject({ shown: 0, countsDown: false });
  });

  it('give a limit per turn again each turn, also when Admin interrupts one', () => {
    let p = setLimitPer(setLimit(started(), null, 60), 'turn');
    p = switchToAdmin(p, at(50));
    p = switchTo(p, 'ann', at(100));
    expect(playerClock(p, 'ann', at(120)).shown).toBe(-10);
    expect(adminSeconds(p, at(120))).toBe(50);
    p = endTurn(p, at(120));
    expect(playerClock(p, 'ann', at(130))).toMatchObject({ shown: 60, total: 70 });
  });

  it('stand still during a pause, which ending the turn ends', () => {
    let p = pause(started(), at(10));
    expect(spent(p, 100)[0]).toBe(10);
    p = pause(resume(p, at(100)), at(105));
    p = endTurn(p, at(200));
    expect(spent(p, 203)).toEqual([15, 3, 0]);
    expect(p.pauses.at(-1)!.end).not.toBeNull();
  });

  it('keep their times when the game clock is adjusted, which drops its pauses', () => {
    let p = resume(pause(started(), at(10)), at(100));
    p = setClock(p, 600, at(110));
    expect(spent(p, 115)[0]).toBe(25);
    expect(gameSeconds(p, at(115))).toBe(605);
  });

  it('follow a changed order from whoever is playing', () => {
    let p = movePlayer(started(), 'cy', 0);
    expect(turnOrder(p)).toEqual(['cy', 'ann', 'bo']);
    expect(p.turns!.player).toBe('ann');
    p = movePlayer(p, 'bo', 0);
    expect(endTurn(p, at(5)).turns!.player).toBe('bo');
    expect(movePlayer(p, 'bo', -1)).toBe(p);
  });

  it('go on with the next player when the one playing leaves, and include who joins', () => {
    const p = removePlayer(started(), 'ann', at(20));
    expect(p.turns).toMatchObject({ player: 'bo', order: ['bo', 'cy'], spent: {} });
    expect(spent(p, 25)).toEqual([5, 0]);
    expect(turnOrder({ ...p, players: [...p.players, player('di')] })).toEqual(['bo', 'cy', 'di']);
  });

  it('stop with the game', () => {
    const p = finish(started(), at(30));
    expect(p.turns).toMatchObject({ player: null, clock: null, since: null } satisfies Partial<TurnTimers>);
    expect(spent(p, 500)).toEqual([30, 0, 0]);
  });
});

describe('rounds', () => {
  it('run Admin in between, then the first player of the new order', () => {
    let p = endRound(endTurn(started(), at(10)), at(30));
    expect(p).toMatchObject({ round: { number: 1, over: true }, turns: { clock: 'admin' } });
    expect(endTurn(p, at(35))).toBe(p);
    expect(endRound(p, at(35))).toBe(p);
    p = startNextRound(movePlayer(p, 'cy', 0), at(60));
    expect(p).toMatchObject({ round: { number: 2, over: false }, turns: { clock: 'player', player: 'cy' } });
    expect(adminSeconds(p, at(70))).toBe(30);
    expect(spent(p, 70)).toEqual([10, 20, 10]);
    expect(startNextRound(p, at(70))).toBe(p);
  });

  it('stop every timer in between without Admin, also when it is removed then', () => {
    expect(endRound(setAdmin(started(), false, at(0)), at(10)).turns).toMatchObject({ clock: null, since: null });
    expect(setAdmin(endRound(started(), at(10)), false, at(20)).turns).toMatchObject({ clock: null, since: null, adminSpent: 10_000 });
  });

  it('go on with the same turn when ended by mistake', () => {
    const p = reopenRound(endRound(endTurn(started(), at(10)), at(30)), at(40));
    expect(p).toMatchObject({ round: { number: 1, over: false }, turns: { clock: 'player', player: 'bo', turnSpent: 20_000 } });
  });

  it('work without turn timers, and add a round to the scoresheet only when it is needed', () => {
    const rows = [{ ...newRow('Points'), perRound: true }];
    let p = startGame(play({ sheet: { rows, rounds: 2, off: [], values: {} } }), at(0));
    p = startNextRound(endRound(p, at(10)), at(20));
    expect(p.sheet!.rounds).toBe(2);
    p = startNextRound(endRound(p, at(30)), at(40));
    expect(p.sheet!.rounds).toBe(3);
    expect(p.turns).toBeUndefined();
  });
});
