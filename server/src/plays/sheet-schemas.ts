import * as v from 'valibot';

export const ROW_KINDS = ['number', 'count', 'choice', 'tiebreak'] as const;
export const SHEET_SCORINGS = ['highest', 'lowest', 'coop', 'teams'] as const;
export const MAX_ROWS = 30;
export const MAX_ROUNDS = 30;

/** At most two decimals, as the score fields allow. */
export const twoDecimals = (n: number) => Number.isFinite(n) && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

const localId = (field: string) => v.pipe(v.string(), v.minLength(1, `${field} is required`), v.maxLength(36, `${field} is too long`));
const label = (field: string) =>
  v.pipe(v.string(), v.trim(), v.minLength(1, `${field} is required`), v.maxLength(40, `${field} must be at most 40 characters`));
const points = v.pipe(v.number('Points must be a number'), v.check(twoDecimals, 'Points may have at most two decimals'));
const unique = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;

export const sheetRowSchema = v.pipe(
  v.object({
    /** Unique within the sheet, and the same in the copies plays keep. */
    id: localId('Row id'),
    name: label('Row name'),
    kind: v.picklist(ROW_KINDS, 'kind must be number, count, choice or tiebreak'),
    perRound: v.boolean(),
    optional: v.boolean(),
    points: v.nullable(points),
    options: v.array(v.object({ id: localId('Option id'), label: label('Option'), points })),
    lowestWins: v.boolean(),
    /** What another row must hold for this one to score. Older app versions leave it out; one that names no row is ignored. */
    needs: v.optional(
      v.nullable(v.object({ rowId: localId('Needed row id'), atLeast: points, options: v.pipe(v.array(localId('Option id')), v.maxLength(10, 'At most 10 options')) })),
    ),
  }),
  v.check((r) => (r.kind === 'count') === (r.points !== null), 'Points are for rows that count items'),
  v.check((r) => (r.kind === 'choice' ? r.options.length >= 2 && r.options.length <= 10 : r.options.length === 0), 'A choice row needs 2 to 10 options'),
  v.check((r) => unique(r.options), 'Option ids must be unique'),
  v.check((r) => r.kind !== 'tiebreak' || !r.perRound, 'A tie-breaker is not per round'),
);

const rows = v.pipe(
  v.array(sheetRowSchema),
  v.minLength(1, 'A scoresheet needs at least one row'),
  v.maxLength(MAX_ROWS, `A scoresheet can have at most ${MAX_ROWS} rows`),
  v.check((items) => unique(items), 'Row ids must be unique'),
);

const rounds = v.pipe(v.number(), v.integer('rounds must be a whole number'), v.minValue(1), v.maxValue(MAX_ROUNDS, `At most ${MAX_ROUNDS} rounds`));

export const scoresheetSchema = v.pipe(
  v.object({
    id: v.pipe(v.string(), v.uuid('id must be a UUID')),
    bggId: v.nullable(v.pipe(v.number(), v.integer('bggId must be a whole number'), v.minValue(1, 'bggId must be positive'))),
    placeholderId: v.nullable(v.pipe(v.string(), v.uuid('placeholderId must be a UUID'))),
    scoring: v.picklist(SHEET_SCORINGS, 'scoring must be highest, lowest, coop or teams'),
    rows,
    /** How many rounds a play starts with. */
    rounds: v.optional(v.nullable(rounds)),
  }),
  v.check((s) => (s.bggId === null) !== (s.placeholderId === null), 'A scoresheet needs either a game or a placeholder, not both'),
);

const entered = v.nullable(v.union([v.pipe(v.number(), v.check(twoDecimals)), v.pipe(v.string(), v.maxLength(36))], 'Not a score'));

/** A play's copy of the rows and what was entered. Whether it adds up is never checked: that would lose the play. */
export const playSheetSchema = v.object({
  rows,
  rounds,
  /** Optional rows not used in this play. */
  off: v.pipe(v.array(v.string()), v.maxLength(MAX_ROWS)),
  /** Player id, then row id, to one value per round. */
  values: v.record(v.string(), v.record(v.string(), v.pipe(v.array(entered), v.maxLength(MAX_ROUNDS, `At most ${MAX_ROUNDS} rounds`)))),
});
export type PlaySheet = v.InferOutput<typeof playSheetSchema>;

/** Without values for players and rows that aren't there, such as someone removed from the play. */
export function withoutStrays(sheet: PlaySheet, playerIds: string[]): PlaySheet {
  const [people, known] = [new Set(playerIds), new Set(sheet.rows.map((r) => r.id))];
  const values = Object.entries(sheet.values)
    .filter(([id]) => people.has(id))
    .map(([id, cells]) => [id, Object.fromEntries(Object.entries(cells).filter(([rowId]) => known.has(rowId)))] as const);
  return { ...sheet, values: Object.fromEntries(values) };
}
