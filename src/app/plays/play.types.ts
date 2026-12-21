export type Scoring = 'highest' | 'lowest' | 'coop' | 'teams' | 'none';
export type CoopResult = 'won' | 'lost';
export type PlayStatus = 'in_progress' | 'finished';

/** In the order the scoring switch shows them. */
export const SCORINGS: { value: Scoring; label: string }[] = [
  { value: 'highest', label: 'Highest' },
  { value: 'lowest', label: 'Lowest' },
  { value: 'coop', label: 'Co-op' },
  { value: 'teams', label: 'Teams' },
  { value: 'none', label: 'No scores' },
];

/** A stretch when the clock was stopped. `end` is null while it lasts. */
export type Pause = { start: string; end: string | null };

export type PlayPlayer = {
  /** Unique within the play, so scores stay attached when the list changes. */
  id: string;
  guestId: string | null;
  /** The user who logged the play. */
  isMe: boolean;
  /** Copied when the player is added, so renaming a guest leaves old plays alone. */
  name: string;
  score: number | null;
  team: string | null;
  /** Stored, never worked out when reading. */
  won: boolean;
};

export type Play = {
  id: string;
  status: PlayStatus;
  bggId: number | null;
  placeholderId: string | null;
  gameName: string;
  /** YYYY-MM-DD, the device's local date when the play was created. */
  playedOn: string;
  setupStartedAt: string | null;
  gameStartedAt: string | null;
  endedAt: string | null;
  pauses: Pause[];
  scoring: Scoring;
  coopResult: CoopResult | null;
  players: PlayPlayer[];
  notes: string | null;
  createdAt?: string;
  updatedAt: string;
};

export type Guest = { id: string; name: string; linkedUserId: null; createdAt?: string; updatedAt: string };

/** One per user and game. */
export type Rating = { id: string; bggId: number; rating: number; ratedAt: string; createdAt?: string; updatedAt: string };

export type PlayPhoto = {
  id: string;
  playId: string;
  width: number;
  height: number;
  bytes: number;
  takenAt: string;
  /** Set by the server (1) once the image has arrived; missing or 0 until then. */
  uploaded?: number;
  createdAt?: string;
  updatedAt: string;
};
