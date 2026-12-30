import { Play } from './play.types';
import { formatClock, formatSigned, gameSeconds, isPaused, isStale, phase, setupSeconds } from './play-times';
import { adminSeconds, playerClock } from './play-turns';

/** "You, Sam and Priya". */
export function playerNames(play: Play): string {
  const names = play.players.map(p => (p.isMe ? 'You' : p.name));
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** "Sam won", "Sam and Priya won", "Won together", "Lost together", or null. */
export function resultText(play: Play): string | null {
  if (play.scoring === 'coop') return play.coopResult === 'won' ? 'Won together' : play.coopResult === 'lost' ? 'Lost together' : null;
  const winners = play.players.filter(p => p.won).map(p => (p.isMe ? 'You' : p.name));
  if (winners.length === 0) return null;
  const list = winners.length === 1 ? winners[0] : `${winners.slice(0, -1).join(', ')} and ${winners.at(-1)}`;
  return `${list} won`;
}

/** What a running play's clock shows: "Setup 4:12", "Game 32:05 · Paused", "Sam 1:20 · Game 32:05", "Started yesterday · Finish or discard". */
export function runningText(play: Play, now: Date): string {
  if (isStale(play, now)) return 'Started yesterday · Finish or discard';
  const current = phase(play);
  const paused = isPaused(play) ? ' · Paused' : '';
  if (current === 'setup') return `Setup ${formatClock(setupSeconds(play, now) ?? 0)}${paused}`;
  if (current === 'game') return `${turnText(play, now)}Game ${formatClock(gameSeconds(play, now) ?? 0)}${paused}`;
  if (current === 'ended') return 'Entering scores';
  return 'Choosing players';
}

/** The running turn or Admin clock: "Sam 1:20 · ", or '' when none runs. */
function turnText(play: Play, now: Date): string {
  const { turns } = play;
  if (turns?.clock === 'admin') return `Admin ${formatClock(adminSeconds(play, now))} · `;
  const player = turns?.clock === 'player' && play.players.find(p => p.id === turns.player);
  return player ? `${player.name} ${formatSigned(playerClock(play, player.id, now).shown)} · ` : '';
}

/** "21 Dec", or "21 Dec 2025" outside this year. */
export function shortDate(playedOn: string): string {
  const [y, m, d] = playedOn.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}
