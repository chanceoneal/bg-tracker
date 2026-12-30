import * as v from 'valibot';
import { playSheetSchema, twoDecimals, withoutStrays } from './sheet-schemas.js';

export const PLAY_STATUSES = ['in_progress', 'finished'] as const;
export const SCORINGS = ['highest', 'lowest', 'coop', 'teams', 'none'] as const;
export const COOP_RESULTS = ['won', 'lost'] as const;
const MAX_PLAYERS = 20;
/** The largest photo the server stores, in bytes. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

const uuid = (field: string) => v.pipe(v.string(), v.uuid(`${field} must be a UUID`));
const timestamp = (field: string) => v.pipe(v.string(), v.isoTimestamp(`${field} must be a timestamp`));
const positiveInt = (field: string) =>
  v.pipe(v.number(), v.integer(`${field} must be a whole number`), v.minValue(1, `${field} must be positive`));

const isDate = (s: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!));
  return date.getUTCFullYear() === +match[1]! && date.getUTCMonth() === +match[2]! - 1 && date.getUTCDate() === +match[3]!;
};

const player = v.object({
  id: uuid('Player id'),
  /** A friend's account. Older app versions don't send it. */
  userId: v.optional(v.nullable(uuid('userId')), null),
  guestId: v.nullable(uuid('guestId')),
  isMe: v.boolean(),
  name: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, 'Player name is required'),
    v.maxLength(50, 'Player name must be at most 50 characters'),
  ),
  score: v.nullable(v.pipe(v.number('Score must be a number'), v.check(twoDecimals, 'Scores may have at most two decimals'))),
  team: v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1, 'Team is required'), v.maxLength(30, 'Team must be at most 30 characters'))),
  won: v.boolean(),
});

const pause = v.object({ start: timestamp('Pause start'), end: v.nullable(timestamp('Pause end')) });

const spentMs = v.pipe(v.number(), v.integer('Turn times must be whole milliseconds'), v.minValue(0, "Turn times can't be negative"));
/** Whether it fits the players and times is never checked: that would lose the play. */
const turnTimers = v.object({
  order: v.pipe(v.array(uuid('Turn order')), v.maxLength(MAX_PLAYERS, `A play can have at most ${MAX_PLAYERS} players`)),
  /** Player id to seconds. */
  limits: v.record(uuid('Limit'), v.pipe(positiveInt('A limit'), v.maxValue(86_400, 'A limit can be at most 24 hours'))),
  limitPer: v.picklist(['game', 'turn'], 'limitPer must be game or turn'),
  admin: v.boolean(),
  player: v.nullable(uuid('Turn player')),
  clock: v.nullable(v.picklist(['player', 'admin'], 'clock must be player or admin')),
  since: v.nullable(timestamp('Turn start')),
  turnSpent: spentMs,
  /** Player id to milliseconds. */
  spent: v.record(uuid('Turn time'), spentMs),
  adminSpent: spentMs,
});
const playRound = v.object({ number: positiveInt('Round'), over: v.boolean() });

type PlayShape = {
  status: (typeof PLAY_STATUSES)[number];
  bggId: number | null;
  placeholderId: string | null;
  setupStartedAt: string | null;
  gameStartedAt: string | null;
  endedAt: string | null;
  pauses: { start: string; end: string | null }[];
  scoring: (typeof SCORINGS)[number];
  coopResult: (typeof COOP_RESULTS)[number] | null;
  players: v.InferOutput<typeof player>[];
};

const ms = (s: string | null) => (s === null ? null : Date.parse(s));

function timesInOrder(p: PlayShape): boolean {
  const times = [ms(p.setupStartedAt), ms(p.gameStartedAt), ms(p.endedAt)].filter((t): t is number => t !== null);
  if (p.endedAt !== null && p.gameStartedAt === null) return false;
  return times.every((t, i) => i === 0 || times[i - 1]! <= t);
}

function pausesFit(p: PlayShape): boolean {
  if (p.pauses.length === 0) return true;
  const first = ms(p.setupStartedAt) ?? ms(p.gameStartedAt);
  if (first === null) return false;
  const last = ms(p.endedAt);
  let previousEnd = first;
  for (const [i, { start, end }] of p.pauses.entries()) {
    const s = ms(start)!;
    const e = ms(end);
    if (s < previousEnd) return false;
    if (e === null) {
      if (i !== p.pauses.length - 1 || p.status !== 'in_progress' || last !== null) return false;
      continue;
    }
    if (e < s || (last !== null && e > last)) return false;
    previousEnd = e;
  }
  return true;
}

const coopMatches = (p: PlayShape) =>
  p.scoring !== 'coop' || p.players.every((pl) => pl.won === (p.coopResult === 'won'));

export const playSchema = v.pipe(
  v.object({
    id: uuid('id'),
    status: v.picklist(PLAY_STATUSES, 'status must be in_progress or finished'),
    bggId: v.nullable(positiveInt('bggId')),
    placeholderId: v.nullable(uuid('placeholderId')),
    gameName: v.pipe(v.string(), v.minLength(1, 'Game name is required'), v.maxLength(300, 'Game name must be at most 300 characters')),
    playedOn: v.pipe(v.string(), v.check(isDate, 'playedOn must be a date (YYYY-MM-DD)')),
    setupStartedAt: v.nullable(timestamp('setupStartedAt')),
    gameStartedAt: v.nullable(timestamp('gameStartedAt')),
    endedAt: v.nullable(timestamp('endedAt')),
    pauses: v.pipe(v.array(pause), v.maxLength(50, 'A play can have at most 50 pauses')),
    scoring: v.picklist(SCORINGS, 'scoring must be highest, lowest, coop, teams or none'),
    coopResult: v.nullable(v.picklist(COOP_RESULTS, 'coopResult must be won or lost')),
    players: v.pipe(
      v.array(player),
      v.minLength(1, 'A play needs at least one player'),
      v.maxLength(MAX_PLAYERS, `A play can have at most ${MAX_PLAYERS} players`),
    ),
    notes: v.nullable(v.pipe(v.string(), v.maxLength(2000, 'Notes must be at most 2000 characters'))),
    /** The game night it was started from. Never checked: a play isn't refused because its night is over. */
    nightId: v.optional(v.nullable(uuid('nightId')), null),
    /** Left out by older app versions, which must not clear it: see `keepIfMissing`. */
    sheet: v.optional(v.nullable(playSheetSchema)),
    /** Turn timers and the round being played, kept for the logger only. Newer than `sheet`, with the same rule. */
    turns: v.optional(v.nullable(turnTimers)),
    round: v.optional(v.nullable(playRound)),
  }),
  v.check((p) => (p.bggId === null) !== (p.placeholderId === null), 'A play needs either a game or a placeholder, not both'),
  v.check((p) => p.coopResult === null || p.scoring === 'coop', 'coopResult is only for co-op games'),
  v.check((p) => coopMatches(p), "Every player's result must match the co-op result"),
  v.check((p) => new Set(p.players.map((pl) => pl.id)).size === p.players.length, 'Player ids must be unique'),
  v.check((p) => p.players.filter((pl) => pl.isMe).length <= 1, 'Only one player can be you'),
  v.check((p) => p.players.every((pl) => pl.userId === null || (!pl.isMe && pl.guestId === null)), 'A friend is neither you nor a guest'),
  v.check((p) => {
    const accounts = p.players.flatMap((pl) => (pl.userId === null ? [] : [pl.userId]));
    return new Set(accounts).size === accounts.length;
  }, 'A friend can be in a play only once'),
  v.check((p) => p.scoring === 'teams' || p.players.every((pl) => pl.team === null), 'Teams are only for team games'),
  v.check((p) => timesInOrder(p), 'Play times are out of order'),
  v.check((p) => pausesFit(p), "Pauses must be in order, not overlap and fall inside the play's times"),
  v.transform((p) => (p.sheet ? { ...p, sheet: withoutStrays(p.sheet, p.players.map((pl) => pl.id)) } : p)),
);

export const guestSchema = v.object({
  id: uuid('id'),
  name: v.pipe(v.string(), v.trim(), v.minLength(1, 'Name is required'), v.maxLength(50, 'Name must be at most 50 characters')),
  /** The friend this guest turned out to be. Push checks that they are one. */
  linkedUserId: v.nullable(uuid('linkedUserId')),
});

/** What a user has decided about plays: a shared one to hide, or two that aren't duplicates. */
export const playMarkSchema = v.pipe(
  v.object({
    id: uuid('id'),
    kind: v.picklist(['hidden', 'not_duplicate'], 'kind must be hidden or not_duplicate'),
    playId: uuid('playId'),
    otherPlayId: v.nullable(uuid('otherPlayId')),
  }),
  v.check((m) => (m.kind === 'not_duplicate') === (m.otherPlayId !== null), 'otherPlayId is only for not_duplicate'),
);

export const ratingSchema = v.object({
  id: uuid('id'),
  bggId: positiveInt('bggId'),
  rating: v.pipe(
    v.number(),
    v.integer('Rating must be a whole number'),
    v.minValue(1, 'Rating must be from 1 to 10'),
    v.maxValue(10, 'Rating must be from 1 to 10'),
  ),
  ratedAt: timestamp('ratedAt'),
});

export const playPhotoSchema = v.object({
  id: uuid('id'),
  playId: uuid('playId'),
  width: positiveInt('width'),
  height: positiveInt('height'),
  bytes: v.pipe(positiveInt('bytes'), v.maxValue(MAX_PHOTO_BYTES, 'Photos must be at most 3 MB')),
  takenAt: timestamp('takenAt'),
});
