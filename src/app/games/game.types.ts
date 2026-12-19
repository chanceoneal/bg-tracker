export type GameRef = { bggId: number; name: string };

export type Game = {
  bggId: number;
  kind: 'base' | 'expansion';
  name: string;
  year: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  bestPlayers: number[];
  minTime: number | null;
  maxTime: number | null;
  playingTime: number | null;
  weight: number | null;
  bggRating: number | null;
  bggRatingsCount: number | null;
  description: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  fetchedAt: string;
  expansions: GameRef[];
  baseGames: GameRef[];
};

export type PlaceholderGame = {
  id: string;
  name: string;
  matchedBggId: number | null;
  createdAt?: string;
  updatedAt: string;
};

export type SeenItem =
  | { kind: 'game'; game: Game; at: number }
  | { kind: 'placeholder'; placeholder: PlaceholderGame; at: number };
