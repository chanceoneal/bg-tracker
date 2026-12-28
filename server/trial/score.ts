import type { Reading, ReadingRequest } from '../src/photos/reading-schemas.js';

/** One photo's right answer, as written in its JSON file. `values` maps a row's name to its value, or to one per round. */
export type Expected = {
  kind: ReadingRequest['kind'];
  rounds?: number;
  rows?: { name: string; kind?: ReadingRequest['rows'][number]['kind']; perRound?: boolean; points?: number; options?: string[] }[];
  players: { name: string; color?: string; total?: number | null; values?: Record<string, Cell | Cell[]> }[];
};
type Cell = number | string | null;

export type Score = { expected: number; right: number; wrongMarked: number; wrongUnmarked: number; missed: number; mistakes: string[] };

const playerId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

/** Rows and options use their names as ids, so an answer is easy to read. */
export function toRequest(e: Expected): ReadingRequest {
  return {
    kind: e.kind,
    rounds: e.rounds ?? 1,
    players: e.players.map((p, i) => ({ id: playerId(i), name: p.name, color: p.color ?? null })),
    rows: (e.rows ?? []).map((r) => ({
      id: r.name,
      name: r.name,
      kind: r.kind ?? 'number',
      perRound: r.perRound ?? false,
      optional: false,
      points: r.kind === 'count' ? (r.points ?? 1) : null,
      options: (r.options ?? []).map((label) => ({ id: label, label, points: 0 })),
      lowestWins: false,
    })),
  };
}

/** Compares a reading with the right answer. A value made up for an empty cell counts as a mistake too. */
export function scoreReading(e: Expected, reading: Reading | null): Score {
  const score: Score = { expected: 0, right: 0, wrongMarked: 0, wrongUnmarked: 0, missed: 0, mistakes: [] };
  const compare = (where: string, want: Cell, got: Cell, sure: boolean) => {
    if (want === null && got === null) return;
    score.expected++;
    if (want === got) {
      score.right++;
      return;
    }
    if (got === null) score.missed++;
    else if (sure) score.wrongUnmarked++;
    else score.wrongMarked++;
    score.mistakes.push(`${where}: ${got === null ? 'not read' : `read ${got}${sure ? '' : ' (marked)'}`}, should be ${want ?? 'empty'}`);
  };
  e.players.forEach((p, i) => {
    const read = reading?.players.find((r) => r.playerId === playerId(i));
    if (e.kind !== 'board') compare(`${p.name}, total`, p.total ?? null, read?.total ?? null, read?.sure ?? false);
    if (e.kind === 'track') return;
    for (const row of e.rows ?? []) {
      if (e.kind === 'board' && row.kind !== 'count') continue;
      const want = p.values?.[row.name] ?? null;
      const cells = Array.isArray(want) ? want : [want];
      for (let round = 0; round < (row.perRound ? (e.rounds ?? 1) : 1); round++) {
        const cell = read?.values.find((x) => x.rowId === row.name && x.round === round);
        compare(`${p.name}, ${row.name}${row.perRound ? ` ${round + 1}` : ''}`, cells[round] ?? null, cell?.value ?? null, (cell?.sure ?? false) && (read?.sure ?? false));
      }
    }
  });
  return score;
}
