import { Pause, Play, TurnTimers } from './play.types';

/** Where a play's timers are. A play saved without timing stays `not_started`. */
export type Phase = 'not_started' | 'setup' | 'game' | 'ended';

const DAY_MS = 24 * 60 * 60 * 1000;
const ms = (iso: string) => Date.parse(iso);
const iso = (time: number) => new Date(time).toISOString();

export function phase(play: Play): Phase {
  if (play.endedAt) return 'ended';
  if (play.gameStartedAt) return 'game';
  if (play.setupStartedAt) return 'setup';
  return 'not_started';
}

export function isPaused(play: Play): boolean {
  return play.pauses.at(-1)?.end === null;
}

/** When the play began: its first timer, or when it was created. */
function startedAt(play: Play): number | null {
  const start = play.setupStartedAt ?? play.gameStartedAt ?? play.createdAt ?? null;
  return start === null ? null : ms(start);
}

/** A play in progress for over 24 hours. Its clocks stop there; nothing finishes it automatically. */
export function isStale(play: Play, now: Date): boolean {
  const start = startedAt(play);
  return play.status === 'in_progress' && start !== null && now.getTime() - start > DAY_MS;
}

/** `now`, held at 24 hours after the start for a stale play. */
function clockNow(play: Play, now: Date): number {
  const start = startedAt(play);
  return isStale(play, now) && start !== null ? start + DAY_MS : now.getTime();
}

/** Milliseconds of pause inside [from, to]; an open pause lasts until `now`. */
function pausedWithin(pauses: Pause[], from: number, to: number, now: number): number {
  let total = 0;
  for (const pause of pauses) {
    const start = Math.max(ms(pause.start), from);
    const end = Math.min(pause.end === null ? now : ms(pause.end), to);
    if (end > start) total += end - start;
  }
  return total;
}

function seconds(play: Play, from: string | null, to: string | null, now: Date): number | null {
  if (from === null) return null;
  // A finished play whose phase has no end has no time for it.
  if (to === null && play.status === 'finished') return null;
  const current = clockNow(play, now);
  const start = ms(from);
  const end = to === null ? current : ms(to);
  const elapsed = end - start - pausedWithin(play.pauses, start, end, current);
  return Math.max(0, Math.floor(elapsed / 1000));
}

/** Setup time without its pauses: null before setup starts, counting up while it runs. */
export function setupSeconds(play: Play, now: Date): number | null {
  return seconds(play, play.setupStartedAt, play.gameStartedAt, now);
}

/** Game time without its pauses: null before the game starts, counting up while it runs. */
export function gameSeconds(play: Play, now: Date): number | null {
  return seconds(play, play.gameStartedAt, play.endedAt, now);
}

/** Milliseconds the running turn or Admin clock has counted since it was last stored. */
export function unsettledMs(play: Play, now: Date): number {
  const { turns } = play;
  if (!turns?.since || turns.clock === null) return 0;
  const [start, end] = [ms(turns.since), clockNow(play, now)];
  return Math.max(0, end - start - pausedWithin(play.pauses, start, end, end));
}

/** Stores what the running turn or Admin clock has counted. Do this before anything moves the pauses. */
export function settleTurns(play: Play, now: Date): Play {
  const { turns } = play;
  if (!turns || turns.clock === null) return play;
  const counted = unsettledMs(play, now);
  const next: TurnTimers = { ...turns, since: iso(now.getTime()) };
  if (turns.clock === 'admin') next.adminSpent += counted;
  else if (turns.player !== null) {
    next.turnSpent += counted;
    next.spent = { ...turns.spent, [turns.player]: (turns.spent[turns.player] ?? 0) + counted };
  }
  return { ...play, turns: next };
}

/** Stops every turn timer for good, keeping their times. */
export function stopTurns(play: Play, now: Date): Play {
  const settled = settleTurns(play, now);
  if (!settled.turns) return play;
  return { ...settled, turns: { ...settled.turns, player: null, clock: null, since: null, turnSpent: 0 } };
}

/** The players in turn order: as arranged, then anyone who joined since. */
export function turnOrder(play: Play): string[] {
  const ids = play.players.map(p => p.id);
  const arranged = (play.turns?.order ?? []).filter(id => ids.includes(id));
  return [...arranged, ...ids.filter(id => !arranged.includes(id))];
}

/** Starts a new turn of `playerId`, ending whichever clock ran and any pause. */
export function beginTurn(play: Play, playerId: string, now: Date): Play {
  const settled = settleTurns(play, now);
  if (!settled.turns) return play;
  return {
    ...settled,
    pauses: closePause(play.pauses, now),
    turns: { ...settled.turns, player: playerId, clock: 'player', since: iso(now.getTime()), turnSpent: 0 },
  };
}

/** Ends an open pause at `now`. */
export function closePause(pauses: Pause[], now: Date): Pause[] {
  const last = pauses.at(-1);
  return last && last.end === null ? [...pauses.slice(0, -1), { start: last.start, end: iso(now.getTime()) }] : pauses;
}

export function startSetup(play: Play, now: Date): Play {
  if (phase(play) !== 'not_started') return play;
  return { ...play, setupStartedAt: iso(now.getTime()) };
}

/** Starts the game, from setup or straight from the players screen, and the first player's turn. A running pause ends here. */
export function startGame(play: Play, now: Date): Play {
  const current = phase(play);
  if (current !== 'not_started' && current !== 'setup') return play;
  const started = { ...play, gameStartedAt: iso(now.getTime()), pauses: closePause(play.pauses, now) };
  return beginTurn(started, turnOrder(started)[0], now);
}

/** Stops the game clock and the turn timers. A running pause ends here. */
export function finish(play: Play, now: Date): Play {
  if (phase(play) !== 'game') return play;
  return { ...stopTurns(play, now), endedAt: iso(now.getTime()), pauses: closePause(play.pauses, now) };
}

export function pause(play: Play, now: Date): Play {
  const current = phase(play);
  if ((current !== 'setup' && current !== 'game') || isPaused(play)) return play;
  return { ...play, pauses: [...play.pauses, { start: iso(now.getTime()), end: null }] };
}

export function resume(play: Play, now: Date): Play {
  if (!isPaused(play)) return play;
  return { ...play, pauses: closePause(play.pauses, now) };
}

/** Removes the parts of pauses inside [from, to], splitting a pause that runs past either edge. */
function withoutPausesBetween(pauses: Pause[], from: number, to: number): Pause[] {
  const kept: Pause[] = [];
  for (const pause of pauses) {
    const start = ms(pause.start);
    const end = pause.end === null ? Infinity : ms(pause.end);
    if (end <= from || start >= to) {
      kept.push(pause);
      continue;
    }
    if (start < from) kept.push({ start: pause.start, end: iso(from) });
    if (end > to) kept.push({ start: iso(to), end: pause.end });
  }
  return kept;
}

/**
 * Sets setup to `minutes` by moving its start, and drops setup's pauses so the number given is the
 * number kept. Null removes the setup time. On a play with no game start, setup ends at `savedAt`.
 */
export function setSetupMinutes(play: Play, minutes: number | null, savedAt: Date): Play {
  const gameStart = play.gameStartedAt ?? iso(savedAt.getTime());
  const pauses = withoutPausesBetween(play.pauses, -Infinity, ms(gameStart));
  if (minutes === null) return { ...play, setupStartedAt: null, pauses };
  return { ...play, gameStartedAt: gameStart, setupStartedAt: iso(ms(gameStart) - minutes * 60_000), pauses };
}

/**
 * Sets the game to `minutes` by moving its end, and drops the game's pauses. Null removes the game
 * time. On a play with no game start, the game ends at `savedAt` and starts `minutes` before.
 */
export function setGameMinutes(play: Play, minutes: number | null, savedAt: Date): Play {
  if (play.gameStartedAt === null) {
    if (minutes === null) return play;
    const end = savedAt.getTime();
    return { ...play, gameStartedAt: iso(end - minutes * 60_000), endedAt: iso(end) };
  }
  const start = ms(play.gameStartedAt);
  const pauses = withoutPausesBetween(play.pauses, start, Infinity);
  if (minutes === null) return { ...play, endedAt: null, pauses };
  return { ...play, endedAt: iso(start + minutes * 60_000), pauses };
}

/**
 * Makes the running clock show `seconds` at `now` by moving its start, and drops that phase's pauses.
 * A paused clock stays paused. A finished setup moves along, so its length is kept. Turn timers keep their times.
 */
export function setClock(play: Play, seconds: number, now: Date): Play {
  const current = phase(play);
  if (current !== 'setup' && current !== 'game') return play;
  const from = ms((current === 'setup' ? play.setupStartedAt : play.gameStartedAt)!);
  const shift = now.getTime() - seconds * 1000 - from;
  const moved = (time: string) => iso(ms(time) + shift);
  const pauses = withoutPausesBetween(play.pauses, from, Infinity).map(p => ({ start: moved(p.start), end: p.end && moved(p.end) }));
  if (isPaused(play)) pauses.push({ start: iso(now.getTime()), end: null });
  return {
    ...settleTurns(play, now),
    setupStartedAt: play.setupStartedAt && moved(play.setupStartedAt),
    gameStartedAt: play.gameStartedAt && moved(play.gameStartedAt),
    pauses,
  };
}

/** Adds `seconds` to the running clock, or takes them off; it stops at zero. */
export function addToClock(play: Play, seconds: number, now: Date): Play {
  const shown = phase(play) === 'setup' ? setupSeconds(play, now) : gameSeconds(play, now);
  return setClock(play, Math.max(0, (shown ?? 0) + seconds), now);
}

/** The device's local date: a play started at 3 a.m. is dated that day. */
export function playedOnFor(created: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())}`;
}

/** "0:42", "1:05:09". */
export function formatClock(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** As `formatClock`, with a minus sign for a countdown that is past zero: "−0:12". */
export function formatSigned(totalSeconds: number): string {
  return totalSeconds < 0 ? `−${formatClock(-totalSeconds)}` : formatClock(totalSeconds);
}

/** "6 min", "1 h 12 min", rounded to the nearest minute. */
export function formatMinutes(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60);
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h} h ${minutes % 60} min` : `${minutes} min`;
}
