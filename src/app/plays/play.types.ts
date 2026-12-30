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
  /** A friend's account. Missing on plays saved before the app had friends. */
  userId?: string | null;
  guestId: string | null;
  /** The user themselves: who logged it on their own plays, and the viewer on a shared one. */
  isMe: boolean;
  /** Copied when the player is added, so renaming a guest leaves old plays alone. */
  name: string;
  score: number | null;
  team: string | null;
  /** Stored, never worked out when reading. */
  won: boolean;
};

/**
 * Whose time is counted next to the game clock: one clock per player, and one for admin. What a clock
 * has counted is stored whenever it stops; the running one goes on from `since`, without the play's pauses.
 */
export type TurnTimers = {
  /** Player IDs in turn order. Read it through `turnOrder`, which knows who joined or left. */
  order: string[];
  /** Player ID to the seconds they have. A player without one counts up. */
  limits: Record<string, number>;
  /** Whether a limit is for all of a player's turns together, or for each one. */
  limitPer: 'game' | 'turn';
  /** Whether there is an Admin clock. */
  admin: boolean;
  /** Whose turn it is, also while the Admin clock runs; null before the first turn. */
  player: string | null;
  /** The clock that runs, or null for none. */
  clock: 'player' | 'admin' | null;
  /** When what is stored was last brought up to date; null when no clock runs. */
  since: string | null;
  /** Milliseconds of the current turn up to `since`. They are in `spent` too. */
  turnSpent: number;
  /** Player ID to milliseconds up to `since`. */
  spent: Record<string, number>;
  adminSpent: number;
};

/** The round being played, or the one that just ended while its scores are entered. */
export type PlayRound = { number: number; over: boolean };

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
  /** The game night it was started from. Missing on older plays. */
  nightId?: string | null;
  /** The rows it was scored with and what was entered. The totals are in each player's `score`. Missing on older plays. */
  sheet?: PlaySheet | null;
  /** Null without turn timers. Missing on older plays. */
  turns?: TurnTimers | null;
  /** Null until a round is ended. Missing on older plays. */
  round?: PlayRound | null;
  createdAt?: string;
  updatedAt: string;
};

export type SheetScoring = Exclude<Scoring, 'none'>;
export type RowKind = 'number' | 'count' | 'choice' | 'tiebreak';
export type SheetOption = { id: string; label: string; points: number };

/**
 * What another row must hold for this one to score: at least `atLeast`, or for a set choice one of
 * `options`. The one that doesn't fit the other row's kind is unused.
 */
export type RowNeed = { rowId: string; atLeast: number; options: string[] };

/** One line of a scoresheet. `points` is only for `count`, `options` for `choice`, `lowestWins` for `tiebreak`. */
export type SheetRow = {
  /** Unique within the sheet, and the same in the copies plays keep. */
  id: string;
  name: string;
  kind: RowKind;
  /** Filled in once per round. Never for a tie-breaker. */
  perRound: boolean;
  /** Can be switched off for a play, as for an expansion that isn't used. */
  optional: boolean;
  points: number | null;
  options: SheetOption[];
  lowestWins: boolean;
  /** Without it the row always scores. Missing on rows saved before rows could be linked. */
  needs?: RowNeed | null;
};

/** One per user and game: a BoardGameGeek game or a placeholder. */
export type Scoresheet = {
  id: string;
  bggId: number | null;
  placeholderId: string | null;
  scoring: SheetScoring;
  rows: SheetRow[];
  /** How many rounds a play starts with. Missing or null on older sheets: one. */
  rounds?: number | null;
  createdAt?: string;
  updatedAt: string;
};

/** What was entered in a cell: a number, or the ID of a choice. */
export type SheetValue = number | string | null;

export type PlaySheet = {
  rows: SheetRow[];
  rounds: number;
  /** Optional rows not used in this play. */
  off: string[];
  /** Player ID, then row ID, to one value per round. */
  values: Record<string, Record<string, SheetValue[]>>;
};

/** A photo of a play someone else logged; it comes with the play. */
export type SharedPhoto = Omit<PlayPhoto, 'playId' | 'updatedAt'>;

/** A finished play a friend logged with the user in it. Read-only, and never has notes or a placeholder. */
export type SharedPlay = Play & { userId: string; loggedBy: string; photos: SharedPhoto[] };

/** The user's own play, or a shared one, which names its logger. */
export type HistoryPlay = Play & { userId?: string; loggedBy?: string };

export type PlayMark = {
  id: string;
  kind: 'hidden' | 'not_duplicate';
  playId: string;
  /** The second play of `not_duplicate`. */
  otherPlayId: string | null;
  createdAt?: string;
  updatedAt: string;
};

/** `linkedUserId` is the friend this guest turned out to be. */
export type Guest = { id: string; name: string; linkedUserId: string | null; createdAt?: string; updatedAt: string };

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
