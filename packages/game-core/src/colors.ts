/**
 * The 16 player/tower colors in seat order. This is the single source of truth
 * shared by the server (seat assignment) and the web palette contract tests.
 *
 * Keep 0..7 in their original order for existing data/UI expectations. Seats
 * 9..16 are hue/value-distinct additions. Candidate spawn-group colors are
 * deliberately NOT part of this list: they are muted ink/mineral tones that
 * must never be mistaken for a player/tower color (see the web baseColors
 * tests).
 */
export const PLAYER_COLORS: string[] = [
  '#1cc8e8',
  '#6c4cff',
  '#38d39f',
  '#ff6b8b',
  '#ffb84d',
  '#4d8dff',
  '#e45cff',
  '#2dd4bf',
  // Seats 9..16 (rooms support up to 16 players). Keep 0..7 in their old
  // order for existing data/UI expectations; these are hue/value-distinct
  // additions checked by config tests.
  '#ff4d4f',
  '#bae637',
  '#ffd23f',
  '#ff7ad9',
  '#7fd1ff',
  '#b197fc',
  '#c49a6c',
  '#f2f4f7',
];
