import { Play, PlayPlayer } from './play.types';
import { withoutTurnsOf } from './play-turns';

/** The server refuses more. */
export const MAX_PLAYERS = 20;

export type NewPlayer = Pick<PlayPlayer, 'guestId' | 'isMe' | 'name'> & { userId: string | null };

/** Adds someone once, sharing any result already chosen for the group or team they join. */
export function addPlayer(play: Play, who: NewPlayer): Play {
  const { players } = play;
  const already = players.some(p => (who.isMe ? p.isMe : who.userId ? p.userId === who.userId : p.guestId === who.guestId));
  if (already || players.length >= MAX_PLAYERS) return play;
  const team = play.scoring === 'teams' ? (players.find(p => p.team !== null)?.team ?? 'Team 1') : null;
  const won = play.scoring === 'coop' ? play.coopResult === 'won' : team !== null && players.some(p => p.team === team && p.won);
  return { ...play, players: [...players, { id: crypto.randomUUID(), ...who, score: null, team, won }] };
}

/** Removes a player with what was entered for them. The last player stays. */
export function removePlayer(before: Play, playerId: string, now = new Date()): Play {
  const players = before.players.filter(p => p.id !== playerId);
  if (players.length === 0 || players.length === before.players.length) return before;
  const play = withoutTurnsOf(before, playerId, now);
  if (!play.sheet) return { ...play, players };
  const { [playerId]: _, ...values } = play.sheet.values;
  return { ...play, players, sheet: { ...play.sheet, values } };
}

/** Whether removing the player loses a score or anything on the scoresheet. */
export function hasEntries(play: Play, playerId: string): boolean {
  const cells = Object.values(play.sheet?.values[playerId] ?? {}).flat();
  return cells.some(v => v !== null) || play.players.some(p => p.id === playerId && p.score !== null);
}
