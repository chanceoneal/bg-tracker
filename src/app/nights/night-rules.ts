import { GameNight, Night, NightGame, NightPerson } from './night.types';

/** A night with nothing happening for this long is over, as on the server. */
const QUIET_MS = 12 * 60 * 60 * 1000;

/** Ended by hand, or quiet for 12 hours. Changes made on this device count before the server knows them. */
export function isOver(night: GameNight, people: NightPerson[], games: NightGame[], now: number): boolean {
  if (night.endedAt !== null) return true;
  const times = [night.lastActivityAt, night.updatedAt, ...people.map(p => p.updatedAt), ...games.map(g => g.updatedAt)];
  return now - Math.max(...times.map(time => Date.parse(time) || 0)) >= QUIET_MS;
}

/** The open nights `me` is at, newest first. */
export function openNights(nights: GameNight[], people: NightPerson[], games: NightGame[], me: string, now: number): Night[] {
  return nights
    .map(night => ({
      ...night,
      people: people.filter(p => p.nightId === night.id).sort(byCreated),
      games: games.filter(g => g.nightId === night.id).sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter(night => night.people.some(p => p.userId === me) && !isOver(night, night.people, night.games, now))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Accounts at these nights that show their lists to everyone there. */
export function sharers(nights: Night[], me: string): Set<string> {
  return new Set(nights.flatMap(n => n.people.flatMap(p => (p.userId && p.userId !== me && p.sharesLists ? [p.userId] : []))));
}

const byCreated = (a: NightPerson, b: NightPerson) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.name.localeCompare(b.name);
