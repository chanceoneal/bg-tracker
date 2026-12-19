import { formatPlayers, formatRating, formatTime, formatWeight } from './game-format';

describe('game facts', () => {
  it('formats players, time, weight and rating', () => {
    expect(formatPlayers(2, 5, [3, 4])).toBe('2–5 (best 3–4)');
    expect(formatTime(40, 80, 80)).toBe('40–80 min');
    expect(formatWeight(2.43)).toBe('2.4 / 5');
    expect(formatRating(7.81)).toBe('7.8');
  });

  it('shows the best counts as a range only when they are consecutive', () => {
    expect(formatPlayers(1, 5, [3])).toBe('1–5 (best 3)');
    expect(formatPlayers(1, 5, [2, 3, 4])).toBe('1–5 (best 2–4)');
    expect(formatPlayers(1, 5, [2, 4])).toBe('1–5 (best 2, 4)');
    expect(formatPlayers(1, 6, [2, 3, 5])).toBe('1–6 (best 2, 3, 5)');
    expect(formatPlayers(1, 5, [])).toBe('1–5');
  });

  it('formats players when a limit is missing or both are the same', () => {
    expect(formatPlayers(2, 2, [])).toBe('2');
    expect(formatPlayers(2, null, [])).toBe('2+');
    expect(formatPlayers(null, 5, [4])).toBe('Up to 5 (best 4)');
    expect(formatPlayers(null, null, [3, 4])).toBe('Best 3–4');
    expect(formatPlayers(null, null, [])).toBeNull();
  });

  it('formats the time from whatever is known', () => {
    expect(formatTime(45, 45, 45)).toBe('45 min');
    expect(formatTime(30, null, 60)).toBe('60 min');
    expect(formatTime(null, 60, 45)).toBe('45 min');
    expect(formatTime(30, null, null)).toBe('30 min');
    expect(formatTime(null, 60, null)).toBe('60 min');
    expect(formatTime(null, null, 90)).toBe('90 min');
    expect(formatTime(null, null, null)).toBeNull();
  });

  it('has nothing to show for an unknown weight or rating', () => {
    expect(formatWeight(null)).toBeNull();
    expect(formatRating(null)).toBeNull();
    expect(formatRating(8)).toBe('8.0');
  });
});
