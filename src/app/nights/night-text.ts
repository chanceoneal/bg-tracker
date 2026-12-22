import { Night } from './night.types';

/** "Game night at yours", "Game night at Sam’s", or just "Game night" when the host has no account. */
export function nightTitle(night: Night, me: string): string {
  if (night.hostUserId === null) return 'Game night';
  if (night.hostUserId === me) return 'Game night at yours';
  const host = night.people.find(p => p.userId === night.hostUserId);
  return host ? `Game night at ${host.name}’s` : 'Game night';
}

/** "Sam", "Sam and Priya", "Sam, Priya and Jordan". */
export function listNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
