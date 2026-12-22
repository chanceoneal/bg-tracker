import { GameIdentity } from '../collection/collection.types';

/** What everyone at a night sees of a play: the game, who logs it and whether it is finished. */
export type NightPlay = { id: string; bggId: number | null; gameName: string; status: 'in_progress' | 'finished'; userId: string; loggedBy: string };

export type GameNight = {
  id: string;
  /** Null when the host has no account. */
  hostUserId: string | null;
  startedAt: string;
  endedAt: string | null;
  /** The account that started it, set by the server; the device fills it in until then. */
  startedBy: string;
  /** When anything last happened there, as the server knows it. */
  lastActivityAt: string;
  plays: NightPlay[];
  createdAt?: string;
  updatedAt: string;
};

/** Someone at a night. `sharesLists` is their own answer to showing their lists to people there who aren't friends. */
export type NightPerson = {
  id: string;
  nightId: string;
  userId: string | null;
  name: string;
  sharesLists: boolean | null;
  createdAt?: string;
  updatedAt: string;
};

/** A game someone brought. */
export type NightGame = GameIdentity & { id: string; nightId: string; ownerId: string | null; createdAt?: string; updatedAt: string };

/** A night with its people and the games brought. */
export type Night = GameNight & { people: NightPerson[]; games: NightGame[] };
