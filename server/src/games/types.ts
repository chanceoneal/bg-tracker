import type { ParsedGame } from '../bgg/parse.js';

export type GameRef = { bggId: number; name: string };

export type Game = Omit<ParsedGame, 'expansions' | 'baseGames'> & {
  fetchedAt: string;
  expansions: GameRef[];
  baseGames: GameRef[];
};
