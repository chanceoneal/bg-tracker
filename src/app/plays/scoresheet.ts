import { Play, PlayPlayer, PlaySheet, RowNeed, SheetRow, SheetScoring, SheetValue } from './play.types';

/** The server refuses more. */
export const MAX_ROWS = 30;
export const MAX_ROUNDS = 30;
export const MAX_OPTIONS = 10;
export const MAX_LABEL = 40;

/** What a sheet is before it belongs to a game: a draft, or a friend's to copy. */
export type SheetContent = { scoring: SheetScoring; rows: SheetRow[]; rounds?: number | null };

/** Short, since it is stored with every value; unique enough within one sheet. */
export const localId = () => crypto.randomUUID().slice(0, 8);

export const newRow = (name = ''): SheetRow => ({
  id: localId(), name, kind: 'number', perRound: false, optional: false, points: null, options: [], lowestWins: false, needs: null,
});

const round2 = (n: number) => Math.round(n * 100) / 100;
export const hasRounds = (sheet: { rows: SheetRow[] }) => sheet.rows.some(r => r.perRound);
export const isOn = (sheet: PlaySheet, row: SheetRow) => !sheet.off.includes(row.id);

export function valueAt(sheet: PlaySheet, playerId: string, rowId: string, round: number): SheetValue {
  return sheet.values[playerId]?.[rowId]?.[round] ?? null;
}

/** What one entered value is worth, whatever the row needs; null when it is empty or adds nothing by its kind. */
export function pointsFor(row: SheetRow, value: SheetValue): number | null {
  if (value === null) return null;
  switch (row.kind) {
    case 'number':
      return typeof value === 'number' ? value : null;
    case 'count':
      return typeof value === 'number' ? round2(value * (row.points ?? 0)) : null;
    case 'choice':
      return row.options.find(o => o.id === value)?.points ?? null;
    case 'tiebreak':
      return null;
  }
}

/** The row another one needs; undefined when it needs none, or that row isn't used in this play. */
export function neededRow(sheet: PlaySheet, row: SheetRow): SheetRow | undefined {
  const needed = row.needs && sheet.rows.find(r => r.id === row.needs!.rowId);
  return needed && isOn(sheet, needed) ? needed : undefined;
}

/**
 * Whether the row this one needs holds enough to let it score. Two rows filled in every round are
 * compared round by round; otherwise all the needed row's rounds count together.
 */
export function isMet(sheet: PlaySheet, playerId: string, row: SheetRow, round: number): boolean {
  const needed = neededRow(sheet, row);
  if (!needed) return true;
  const { atLeast, options } = row.needs!;
  const rounds = !needed.perRound ? [0] : row.perRound ? [round] : [...Array(sheet.rounds).keys()];
  const values = rounds.map(r => valueAt(sheet, playerId, needed.id, r)).filter(v => v !== null);
  if (needed.kind === 'choice') return values.some(v => options.includes(String(v)));
  const numbers = values.filter(v => typeof v === 'number');
  return numbers.length > 0 && round2(numbers.reduce((sum, v) => sum + v, 0)) >= atLeast;
}

/** What a cell adds to the total: 0 when it is filled in but the row it needs isn't there. */
export function pointsAt(sheet: PlaySheet, playerId: string, row: SheetRow, round: number): number | null {
  const points = pointsFor(row, valueAt(sheet, playerId, row.id, round));
  return points === null || isMet(sheet, playerId, row, round) ? points : 0;
}

/** The sum over `rows`, for one round or all of them; null when nothing is filled in. */
function sum(sheet: PlaySheet, playerId: string, rows: SheetRow[], onlyRound?: number): number | null {
  let total: number | null = null;
  for (const row of rows) {
    if (!isOn(sheet, row)) continue;
    const rounds = row.perRound ? sheet.rounds : 1;
    for (let round = 0; round < rounds; round++) {
      if (onlyRound !== undefined && round !== onlyRound) continue;
      const points = pointsAt(sheet, playerId, row, round);
      if (points !== null) total = (total ?? 0) + points;
    }
  }
  return total === null ? null : round2(total);
}

export const totalOf = (sheet: PlaySheet, playerId: string) => sum(sheet, playerId, sheet.rows);
export const roundTotal = (sheet: PlaySheet, playerId: string, round: number) =>
  sum(sheet, playerId, sheet.rows.filter(r => r.perRound), round);

/** Whether anyone has a value, in rows switched off too. */
export const hasValues = (sheet: PlaySheet) =>
  Object.values(sheet.values).some(rows => Object.values(rows).some(cells => cells.some(v => v !== null)));

/** A play's own copy of a game's sheet. Optional rows start off when they were in `lastOff`. */
export function copyForPlay(content: SheetContent, lastOff: string[] = []): PlaySheet {
  return { rows: content.rows, rounds: hasRounds(content) ? (content.rounds ?? 1) : 1, off: content.rows.filter(r => r.optional && lastOff.includes(r.id)).map(r => r.id), values: {} };
}

/** The sheet with places for at least this many rounds, when it has rounds. */
export function withRounds(sheet: PlaySheet, rounds: number): PlaySheet {
  return hasRounds(sheet) && sheet.rounds < rounds ? { ...sheet, rounds: Math.min(rounds, MAX_ROUNDS) } : sheet;
}

/**
 * Puts a changed sheet on the play and writes the scores it changes. A player whose total stays the
 * same keeps their score, so one typed before the sheet was used stays until a value replaces it.
 */
export function withSheet(play: Play, before: PlaySheet, next: PlaySheet): Play {
  const players = play.players.map((p): PlayPlayer => {
    const total = totalOf(next, p.id);
    return total === totalOf(before, p.id) ? p : { ...p, score: total };
  });
  return { ...play, sheet: next, players };
}

export function setValue(play: Play, sheet: PlaySheet, playerId: string, row: SheetRow, round: number, value: SheetValue): Play {
  const cells = [...(sheet.values[playerId]?.[row.id] ?? [])];
  while (cells.length <= round) cells.push(null);
  cells[round] = value;
  const values = { ...sheet.values, [playerId]: { ...sheet.values[playerId], [row.id]: cells } };
  return withSheet(play, sheet, { ...sheet, values });
}

/** Switches an optional row on or off. Its values stay, so switching back restores them. */
export function toggleRow(play: Play, sheet: PlaySheet, rowId: string): Play {
  const off = sheet.off.includes(rowId) ? sheet.off.filter(id => id !== rowId) : [...sheet.off, rowId];
  return withSheet(play, sheet, { ...sheet, off });
}

export function addRound(play: Play, sheet: PlaySheet): Play {
  return sheet.rounds >= MAX_ROUNDS ? play : withSheet(play, sheet, { ...sheet, rounds: sheet.rounds + 1 });
}

export const lastRoundHasValues = (sheet: PlaySheet) =>
  sheet.rows.some(r => r.perRound && Object.values(sheet.values).some(cells => (cells[r.id]?.[sheet.rounds - 1] ?? null) !== null));

export function removeLastRound(play: Play, sheet: PlaySheet): Play {
  if (sheet.rounds <= 1) return play;
  const rounds = sheet.rounds - 1;
  return withSheet(play, sheet, { ...sheet, rounds, values: mapCells(sheet, (_row, cells) => cells.slice(0, rounds)) });
}

function mapCells(sheet: PlaySheet, change: (row: SheetRow, cells: SheetValue[]) => SheetValue[] | null): PlaySheet['values'] {
  const values: PlaySheet['values'] = {};
  for (const [playerId, rows] of Object.entries(sheet.values)) {
    values[playerId] = {};
    for (const row of sheet.rows) {
      const cells = rows[row.id] && change(row, rows[row.id]);
      if (cells) values[playerId][row.id] = cells;
    }
  }
  return values;
}

/** Whether a value typed for a row still means something after the row was changed. */
function fits(value: SheetValue, row: SheetRow): boolean {
  if (value === null) return true;
  if (row.kind === 'choice') return row.options.some(o => o.id === value);
  return typeof value === 'number' && (row.kind !== 'count' || Number.isInteger(value));
}

/**
 * The play's sheet with the game's changed rows, and the names of rows that lose values by it. Fewer
 * `rounds` than are filled in keeps the filled-in ones.
 */
export function changeRows(sheet: PlaySheet, rows: SheetRow[], rounds = sheet.rounds): { sheet: PlaySheet; lost: string[] } {
  const next = new Map(rows.map(r => [r.id, r]));
  const lost = new Set<string>();
  const values = mapCells(sheet, (row, cells) => {
    const changed = next.get(row.id);
    const kept = cells.map((value, round) => (changed && fits(value, changed) && (round === 0 || changed.perRound) ? value : null));
    if (kept.some((value, i) => value !== cells[i])) lost.add(row.name);
    return changed ? (changed.perRound ? kept : kept.slice(0, 1)) : null;
  });
  const off = sheet.off.filter(id => next.get(id)?.optional);
  const filled = Object.values(values).flatMap(rows => Object.values(rows).flatMap(cells => cells.map((v, i) => (v === null ? 0 : i + 1))));
  return { sheet: { rows, rounds: hasRounds({ rows }) ? Math.max(rounds, ...filled) : 1, off, values }, lost: [...lost] };
}

/** The tie-breakers in use, first one first. */
export const tieBreakers = (sheet: PlaySheet) => sheet.rows.filter(r => r.kind === 'tiebreak' && isOn(sheet, r));

function needsNoChoice(rows: SheetRow[], row: SheetRow): boolean {
  return rows.find(r => r.id === row.needs?.rowId)?.kind === 'choice' && row.needs!.options.length === 0;
}

/** What a saved sheet needs, or '' when it is fine. */
export function problemWith(rows: SheetRow[]): string {
  if (rows.length === 0) return 'Add at least one row.';
  if (rows.length > MAX_ROWS) return `A scoresheet can have at most ${MAX_ROWS} rows.`;
  for (const [i, row] of rows.entries()) {
    if (!row.name.trim()) return `Row ${i + 1} needs a name.`;
    if (row.kind === 'count' && row.points === null) return `${row.name} needs its points per item.`;
    if (row.kind === 'choice') {
      if (row.options.length < 2) return `${row.name} needs at least two choices.`;
      if (row.options.some(o => !o.label.trim())) return `Every choice of ${row.name} needs a name.`;
    }
    if (needsNoChoice(rows, row)) return `Pick which choice lets ${row.name} score.`;
  }
  return rows.every(r => r.kind === 'tiebreak') ? 'Add a row that scores points.' : '';
}

/** The row with only the settings its kind uses, as the server wants it. */
export function cleanRow(row: SheetRow): SheetRow {
  return {
    ...row,
    name: row.name.trim(),
    perRound: row.perRound && row.kind !== 'tiebreak',
    points: row.kind === 'count' ? row.points : null,
    options: row.kind === 'choice' ? row.options.map(o => ({ ...o, label: o.label.trim() })) : [],
    lowestWins: row.lowestWins && row.kind === 'tiebreak',
    needs: row.kind === 'tiebreak' ? null : (row.needs ?? null),
  };
}

/** A new link to `needed`: at least one of it, or any choice that is worth points. */
export function needFor(needed: SheetRow): RowNeed {
  return { rowId: needed.id, atLeast: 1, options: needed.kind === 'choice' ? needed.options.filter(o => o.points > 0).map(o => o.id) : [] };
}

/** Puts links right after `rows` changed: one to a deleted row goes, one to a row of another kind starts over. */
export function fixNeeds(rows: SheetRow[], before: SheetRow[]): SheetRow[] {
  return rows.map(row => {
    if (!row.needs) return row;
    const { rowId, options } = row.needs;
    const needed = rows.find(r => r.id === rowId);
    if (!needed) return { ...row, needs: null };
    const was = before.find(r => r.id === rowId);
    if (was && (was.kind === 'choice') !== (needed.kind === 'choice')) return { ...row, needs: needFor(needed) };
    const kept = options.filter(id => needed.options.some(o => o.id === id));
    return kept.length === options.length ? row : { ...row, needs: { ...row.needs, options: kept } };
  });
}

/** The same for two sheets that only differ in their IDs, or in how many rounds a play starts with. */
export function sheetKey({ scoring, rows }: SheetContent): string {
  const need = ({ needs }: SheetRow) => {
    const at = rows.findIndex(r => r.id === needs?.rowId);
    if (!needs || at < 0) return null;
    return [at, rows[at].kind === 'choice' ? rows[at].options.map(o => needs.options.includes(o.id)) : needs.atLeast];
  };
  return JSON.stringify([
    scoring,
    rows.map(r => [r.name, r.kind, r.perRound, r.optional, r.points, r.options.map(o => [o.label, o.points]), r.lowestWins, need(r)]),
  ]);
}

const signed = (n: number) => (n < 0 ? `−${-n}` : `${n}`);

/** "Flood is at least 1", or "Road is Yes or Big"; '' for a row that always scores. */
export function needText(row: SheetRow, rows: SheetRow[]): string {
  const needed = rows.find(r => r.id === row.needs?.rowId);
  if (!needed) return '';
  const { atLeast, options } = row.needs!;
  const what = needed.kind === 'choice' ? needed.options.filter(o => options.includes(o.id)).map(o => o.label).join(' or ') : `at least ${signed(atLeast)}`;
  return `${needed.name || 'the other row'} is ${what}`;
}

/** "2 points each · every round · only if Flood is at least 1", or '' for a plain number. `rows` is the whole sheet. */
export function rowText(row: SheetRow, rows: SheetRow[]): string {
  const need = needText(row, rows);
  const parts = [
    row.kind === 'count' && `${signed(row.points ?? 0)} ${Math.abs(row.points ?? 0) === 1 ? 'point' : 'points'} each`,
    row.kind === 'choice' && row.options.map(o => `${o.label} ${signed(o.points)}`).join(', '),
    row.kind === 'tiebreak' && `tie-breaker, ${row.lowestWins ? 'lowest' : 'highest'} wins`,
    row.perRound && 'every round',
    row.optional && 'optional',
    need && `only if ${need}`,
  ];
  return parts.filter(p => p).join(' · ');
}
