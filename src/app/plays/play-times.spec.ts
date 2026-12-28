import { Play } from './play.types';
import {
  addToClock,
  finish,
  formatClock,
  formatMinutes,
  gameSeconds,
  isPaused,
  isStale,
  pause,
  phase,
  playedOnFor,
  resume,
  setClock,
  setGameMinutes,
  setSetupMinutes,
  setupSeconds,
  startGame,
  startSetup,
} from './play-times';

const T0 = Date.UTC(2026, 11, 21, 19, 0);
/** A moment `minutes` after 19:00 UTC. */
const at = (minutes: number) => new Date(T0 + minutes * 60_000);
const iso = (minutes: number) => at(minutes).toISOString();

function play(over: Partial<Play> = {}): Play {
  return {
    id: 'p',
    status: 'in_progress',
    bggId: 1,
    placeholderId: null,
    gameName: 'Cascadia',
    playedOn: '2026-12-21',
    setupStartedAt: null,
    gameStartedAt: null,
    endedAt: null,
    pauses: [],
    scoring: 'highest',
    coopResult: null,
    players: [],
    notes: null,
    createdAt: iso(0),
    updatedAt: iso(0),
    ...over,
  };
}

describe('play times', () => {
  it('works out durations from timestamps', () => {
    let p = play();
    expect(phase(p)).toBe('not_started');
    expect(setupSeconds(p, at(1))).toBeNull();
    p = startSetup(p, at(0));
    expect(phase(p)).toBe('setup');
    expect(setupSeconds(p, at(4))).toBe(240);
    expect(gameSeconds(p, at(4))).toBeNull();
    p = startGame(p, at(6));
    expect(setupSeconds(p, at(30))).toBe(360);
    expect(gameSeconds(p, at(30))).toBe(24 * 60);
    p = finish(p, at(54));
    expect(phase(p)).toBe('ended');
    expect(gameSeconds(p, at(90))).toBe(48 * 60);
  });

  it('starts the game straight from the players screen', () => {
    const p = startGame(play(), at(2));
    expect(p.setupStartedAt).toBeNull();
    expect(gameSeconds(p, at(5))).toBe(180);
  });

  it('ignores buttons pressed in the wrong phase', () => {
    const running = startGame(startSetup(play(), at(0)), at(5));
    expect(startSetup(running, at(9))).toBe(running);
    expect(startGame(running, at(9))).toBe(running);
    expect(finish(play(), at(9)).endedAt).toBeNull();
    expect(pause(play(), at(1))).toEqual(play());
  });

  it('subtracts a closed pause', () => {
    let p = startGame(play(), at(0));
    p = resume(pause(p, at(10)), at(15));
    expect(gameSeconds(p, at(30))).toBe(25 * 60);
  });

  it('stops the clock while paused, even after a restart', () => {
    let p = startGame(play(), at(0));
    p = pause(p, at(10));
    expect(isPaused(p)).toBe(true);
    // A new copy, as the app would read after reopening.
    const reread: Play = JSON.parse(JSON.stringify(p));
    expect(gameSeconds(reread, at(40))).toBe(600);
    expect(isPaused(reread)).toBe(true);
  });

  it('splits a pause that spans Start game between the phases, counting it in neither', () => {
    let p = startSetup(play(), at(0));
    p = pause(p, at(4));
    p = startGame(p, at(8));
    expect(p.pauses).toEqual([{ start: iso(4), end: iso(8) }]);
    expect(setupSeconds(p, at(20))).toBe(240);
    // A pause stored across the boundary (from another device's edit) still counts in neither.
    const across = { ...p, pauses: [{ start: iso(4), end: iso(10) }] };
    expect(setupSeconds(across, at(20))).toBe(240);
    expect(gameSeconds(across, at(20))).toBe(600);
  });

  it('closes a pause when the game starts or finishes', () => {
    let p = pause(startGame(play(), at(0)), at(10));
    p = finish(p, at(20));
    expect(p.pauses).toEqual([{ start: iso(10), end: iso(20) }]);
    expect(gameSeconds(p, at(60))).toBe(600);
  });

  it('does nothing when pausing twice or resuming while running', () => {
    const paused = pause(startGame(play(), at(0)), at(5));
    expect(pause(paused, at(6))).toBe(paused);
    const running = startGame(play(), at(0));
    expect(resume(running, at(6))).toBe(running);
  });

  it('stops clocks at 24 hours for a play left running', () => {
    const p = startGame(play(), at(0));
    expect(isStale(p, at(24 * 60 + 1))).toBe(true);
    expect(isStale(p, at(60))).toBe(false);
    expect(gameSeconds(p, at(30 * 60))).toBe(24 * 3600);
    expect(isStale({ ...p, status: 'finished' }, at(30 * 60))).toBe(false);
  });

  it('edits setup by moving its start and dropping its pauses', () => {
    let p = startSetup(play(), at(0));
    p = resume(pause(p, at(1)), at(2));
    p = startGame(p, at(10));
    p = resume(pause(p, at(20)), at(25));
    p = finish(p, at(60));
    const edited = setSetupMinutes(p, 6, at(70));
    expect(edited.setupStartedAt).toBe(iso(4));
    expect(edited.pauses).toEqual([{ start: iso(20), end: iso(25) }]);
    expect(setupSeconds(edited, at(70))).toBe(360);
    expect(setSetupMinutes(p, null, at(70)).setupStartedAt).toBeNull();
  });

  it('edits the game by moving its end and dropping its pauses', () => {
    let p = startGame(play(), at(0));
    p = resume(pause(p, at(20)), at(25));
    p = finish(p, at(60));
    const edited = setGameMinutes(p, 48, at(70));
    expect(edited.endedAt).toBe(iso(48));
    expect(edited.pauses).toEqual([]);
    expect(gameSeconds({ ...edited, status: 'finished' }, at(90))).toBe(48 * 60);
  });

  it('sets a running clock, which keeps counting', () => {
    let p = resume(pause(startGame(play(), at(0)), at(10)), at(15));
    p = setClock(p, 40 * 60, at(30));
    expect(p.pauses).toEqual([]);
    expect(gameSeconds(p, at(30))).toBe(40 * 60);
    expect(gameSeconds(p, at(35))).toBe(45 * 60);
    expect(setupSeconds(setClock(startSetup(play(), at(0)), 60, at(9)), at(10))).toBe(120);
  });

  it('keeps a paused clock paused at the time given', () => {
    const p = setClock(pause(startGame(play(), at(0)), at(10)), 300, at(20));
    expect(isPaused(p)).toBe(true);
    expect(gameSeconds(p, at(50))).toBe(300);
    expect(gameSeconds(resume(p, at(50)), at(51))).toBe(360);
  });

  it('keeps the setup time and its pauses when the game clock is set', () => {
    let p = resume(pause(startSetup(play(), at(0)), at(2)), at(4));
    p = startGame(p, at(10));
    for (const minutes of [0, 5, 90]) {
      const set = setClock(p, minutes * 60, at(30));
      expect(setupSeconds(set, at(30))).toBe(8 * 60);
      expect(gameSeconds(set, at(30))).toBe(minutes * 60);
      expect(set.pauses).toHaveLength(1);
      expect(Date.parse(set.setupStartedAt!)).toBeLessThanOrEqual(Date.parse(set.pauses[0].start));
      expect(Date.parse(set.pauses[0].end!)).toBeLessThanOrEqual(Date.parse(set.gameStartedAt!));
    }
  });

  it('adds to the clock and takes off, never below zero', () => {
    const p = startGame(play(), at(0));
    expect(gameSeconds(addToClock(p, 300, at(3)), at(3))).toBe(480);
    expect(gameSeconds(addToClock(p, -300, at(3)), at(3))).toBe(0);
  });

  it('starts a clock left running overnight again from the time given', () => {
    const p = setClock(startGame(play(), at(0)), 3600, at(30 * 60));
    expect(isStale(p, at(30 * 60))).toBe(false);
    expect(gameSeconds(p, at(30 * 60 + 1))).toBe(61 * 60);
  });

  it('sets no clock on a play that isn’t running', () => {
    const ended = finish(startGame(play(), at(0)), at(5));
    expect(setClock(ended, 60, at(9))).toBe(ended);
    expect(addToClock(play(), 60, at(9))).toEqual(play());
  });

  it('gives an untimed play times counted back from when it was saved', () => {
    const untimed = play({ status: 'finished' });
    const withGame = setGameMinutes(untimed, 45, at(100));
    expect(withGame.endedAt).toBe(iso(100));
    expect(withGame.gameStartedAt).toBe(iso(55));
    const withBoth = setSetupMinutes(withGame, 5, at(100));
    expect(withBoth.setupStartedAt).toBe(iso(50));
    expect(setupSeconds(withBoth, at(200))).toBe(300);
    const setupOnly = setSetupMinutes(untimed, 5, at(100));
    expect(setupSeconds(setupOnly, at(200))).toBe(300);
    expect(gameSeconds(setupOnly, at(200))).toBeNull();
  });

  it('dates a play by the local day it was created, late nights included', () => {
    expect(playedOnFor(new Date(2026, 11, 21, 23, 50))).toBe('2026-12-21');
    expect(playedOnFor(new Date(2026, 11, 22, 0, 0))).toBe('2026-12-22');
    expect(playedOnFor(new Date(2026, 11, 22, 3, 0))).toBe('2026-12-22');
  });

  it('formats clocks and minutes', () => {
    expect(formatClock(42)).toBe('0:42');
    expect(formatClock(3909)).toBe('1:05:09');
    expect(formatMinutes(359)).toBe('6 min');
    expect(formatMinutes(72 * 60)).toBe('1 h 12 min');
  });
});
