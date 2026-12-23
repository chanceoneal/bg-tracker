import { formatMinutes } from '../plays/play-times';
import { Tile } from './tiles';
import { GameStat, Rate, Summary, percent } from './stats';

export const countOf = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A score or an average, with at most one decimal. */
export const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** Whole hours from ten up: minutes stop mattering in a total. */
const total = (seconds: number) => (seconds >= 36_000 ? `${Math.round(seconds / 3600)} h` : formatMinutes(seconds));

/** Win rate, or a dash when there is nothing to count. */
export function rateTile(wins: Rate): Tile {
  return wins.of === 0
    ? { label: 'Win rate', value: '–', note: 'No results yet' }
    : { label: 'Win rate', value: `${percent(wins)}%`, note: `Won ${wins.won} of ${wins.of} with a result` };
}

export const coopTile = ({ won, of }: Rate): Tile => ({ label: 'Co-op', value: `${won} of ${of}`, note: 'won together' });

export function timeTile({ time, setup, plays }: Summary, one = false): Tile {
  const from = time.timed < plays ? `From ${time.timed} of ${countOf(plays, 'play')}` : '';
  const preparing = setup.average !== null ? `Setup ${formatMinutes(setup.average)}${one ? '' : ' on average'}` : '';
  const value = one ? time.average : time.timed > 0 ? time.total : null;
  return {
    label: one ? 'Average time' : 'Time played',
    value: value === null ? '–' : one ? formatMinutes(value) : total(value),
    note: value === null && !preparing ? 'No timed plays' : [from, preparing].filter(t => t).join(' · '),
  };
}

/** Where a game's own stats are; a friend's made-up game has none, so it opens its plays. */
export function gameLink(game: Pick<GameStat, 'key' | 'bggId' | 'placeholderId'>, params: Record<string, string>): { link: (string | number)[]; params: Record<string, string> } {
  const { game: _, ...rest } = params;
  if (game.bggId !== null) return { link: ['/stats/games', game.bggId], params: rest };
  if (game.placeholderId !== null) return { link: ['/stats/games/p', game.placeholderId], params: rest };
  return { link: ['/stats/history'], params: { ...rest, game: game.key } };
}
