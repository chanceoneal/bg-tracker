import { Play, TurnTimers } from './play.types';
import { beginTurn, closePause, phase, settleTurns, turnOrder, unsettledMs } from './play-times';
import { withRounds, withSheet } from './scoresheet';

/** What a turn timer shows. */
export type TurnClock = {
  /** Seconds left of a limit, below zero once it is used up; else the seconds spent. */
  shown: number;
  /** Whether `shown` counts down. */
  countsDown: boolean;
  over: boolean;
  /** Seconds spent in the whole game. */
  total: number;
};

const toSeconds = (ms: number) => Math.floor(ms / 1000);

export function addTurnTimers(play: Play): Play {
  if (play.turns) return play;
  const turns: TurnTimers = {
    order: play.players.map(p => p.id), limits: {}, limitPer: 'game', admin: true,
    player: null, clock: null, since: null, turnSpent: 0, spent: {}, adminSpent: 0,
  };
  return { ...play, turns };
}

export const removeTurnTimers = (play: Play): Play => (play.turns ? { ...play, turns: null } : play);

/** Whether any turn timer has counted anything. */
export function hasTurnTimes(play: Play, now: Date): boolean {
  const { turns } = play;
  return !!turns && (turns.adminSpent > 0 || Object.values(turns.spent).some(ms => ms > 0) || unsettledMs(play, now) >= 1000);
}

export function playerClock(play: Play, playerId: string, now: Date): TurnClock {
  const turns = play.turns!;
  const current = turns.player === playerId;
  const running = current && turns.clock === 'player' ? unsettledMs(play, now) : 0;
  const total = toSeconds((turns.spent[playerId] ?? 0) + running);
  const limit = turns.limits[playerId];
  if (limit === undefined) return { shown: total, countsDown: false, over: false, total };
  const used = turns.limitPer === 'game' ? total : current ? toSeconds(turns.turnSpent + running) : 0;
  return { shown: limit - used, countsDown: true, over: used > limit, total };
}

export function adminSeconds(play: Play, now: Date): number {
  const turns = play.turns!;
  return toSeconds(turns.adminSpent + (turns.clock === 'admin' ? unsettledMs(play, now) : 0));
}

/** Only a game under way has turns, and not between two rounds. */
const canTakeTurns = (play: Play) => !!play.turns && phase(play) === 'game' && !play.round?.over;

/** Ends the turn and starts the next player's, back to the first after the last. */
export function endTurn(play: Play, now: Date): Play {
  if (!canTakeTurns(play) || play.turns!.clock !== 'player') return play;
  const order = turnOrder(play);
  return beginTurn(play, order[(order.indexOf(play.turns!.player!) + 1) % order.length], now);
}

/** Whose turn it is, or who goes first when nobody's turn has started. */
export function upNow(play: Play): string {
  const order = turnOrder(play);
  const player = play.turns?.player;
  return player && order.includes(player) ? player : order[0];
}

/** Runs a player's clock. The player whose turn it already is goes on with that turn. */
export function switchTo(play: Play, playerId: string, now: Date): Play {
  if (!canTakeTurns(play)) return play;
  const turns = play.turns!;
  if (turns.player !== playerId) return beginTurn(play, playerId, now);
  if (turns.clock === 'player') return play;
  const begun = beginTurn(play, playerId, now);
  return { ...begun, turns: { ...begun.turns!, turnSpent: turns.turnSpent } };
}

/** Runs the Admin clock. The turn waits, and goes on with `switchTo`. */
export function switchToAdmin(play: Play, now: Date): Play {
  if (!play.turns?.admin || phase(play) !== 'game' || play.turns.clock === 'admin') return play;
  const settled = settleTurns(play, now);
  return { ...settled, pauses: closePause(play.pauses, now), turns: { ...settled.turns!, clock: 'admin', since: now.toISOString() } };
}

/** Without the Admin clock, a turn that waited for it goes on. */
export function setAdmin(play: Play, admin: boolean, now: Date): Play {
  if (!play.turns || play.turns.admin === admin) return play;
  if (admin || play.turns.clock !== 'admin') return { ...play, turns: { ...play.turns, admin } };
  const settled = settleTurns(play, now).turns!;
  const goesOn = settled.player !== null && !play.round?.over;
  return { ...play, turns: { ...settled, admin, clock: goesOn ? 'player' : null, since: goesOn ? settled.since : null } };
}

/** Sets the limit of one player, or of everyone; null counts up. */
export function setLimit(play: Play, playerId: string | null, seconds: number | null): Play {
  if (!play.turns) return play;
  const limits = { ...play.turns.limits };
  for (const id of playerId === null ? turnOrder(play) : [playerId]) {
    if (seconds === null) delete limits[id];
    else limits[id] = seconds;
  }
  return { ...play, turns: { ...play.turns, limits } };
}

export function setLimitPer(play: Play, limitPer: TurnTimers['limitPer']): Play {
  return play.turns ? { ...play, turns: { ...play.turns, limitPer } } : play;
}

/** Puts a player at `index` in the turn order. Whose turn it is stays the same. */
export function movePlayer(play: Play, playerId: string, index: number): Play {
  const order = turnOrder(play);
  const from = order.indexOf(playerId);
  if (!play.turns || from < 0 || index < 0 || index >= order.length || from === index) return play;
  order.splice(from, 1);
  order.splice(index, 0, playerId);
  return { ...play, turns: { ...play.turns, order } };
}

export const roundNumber = (play: Play) => play.round?.number ?? 1;

/** Ends the round: the turn stops, and the Admin clock runs if there is one. */
export function endRound(play: Play, now: Date): Play {
  if (phase(play) !== 'game' || play.round?.over) return play;
  const settled = settleTurns(play, now);
  const turns = settled.turns && {
    ...settled.turns,
    clock: settled.turns.admin ? ('admin' as const) : null,
    since: settled.turns.admin ? now.toISOString() : null,
  };
  return { ...play, turns, pauses: closePause(play.pauses, now), round: { number: roundNumber(play), over: true } };
}

/** Takes back ending a round: the turn it interrupted goes on. */
export function reopenRound(play: Play, now: Date): Play {
  if (phase(play) !== 'game' || !play.round?.over) return play;
  const open = { ...play, round: { ...play.round, over: false } };
  return open.turns?.player ? switchTo(open, open.turns.player, now) : open;
}

/** Starts the round after the one that ended, with the first player's turn and a place for its scores. */
export function startNextRound(play: Play, now: Date): Play {
  if (phase(play) !== 'game' || !play.round?.over) return play;
  const number = play.round.number + 1;
  const { sheet } = play;
  const scored = sheet ? withSheet(play, sheet, withRounds(sheet, number)) : play;
  const next = { ...scored, pauses: closePause(play.pauses, now), round: { number, over: false } };
  return beginTurn(next, turnOrder(next)[0], now);
}

/** Takes someone who leaves the play out of the turns. If it was their turn, the next player's starts. */
export function withoutTurnsOf(play: Play, playerId: string, now: Date): Play {
  if (!play.turns) return play;
  let next = play;
  if (play.turns.player === playerId) {
    const order = turnOrder(play);
    const following = order[(order.indexOf(playerId) + 1) % order.length];
    const { turns } = settleTurns(play, now);
    next = { ...play, turns: { ...turns!, player: following === playerId ? null : following, turnSpent: 0 } };
  }
  const { [playerId]: _limit, ...limits } = next.turns!.limits;
  const { [playerId]: _spent, ...spent } = next.turns!.spent;
  return { ...next, turns: { ...next.turns!, order: next.turns!.order.filter(id => id !== playerId), limits, spent } };
}
