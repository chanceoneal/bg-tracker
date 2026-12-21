/** The lists, in the order they are shown. */
export const LIST_NAMES = ['owned', 'wishlist', 'want_to_play'] as const;
export type ListName = (typeof LIST_NAMES)[number];

export const GAME_KINDS = ['base', 'expansion'] as const;
export type GameKind = (typeof GAME_KINDS)[number];
