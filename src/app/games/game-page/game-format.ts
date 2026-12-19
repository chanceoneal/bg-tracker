/** `2–5 (best 3–4)`, or null when nothing is known. */
export function formatPlayers(min: number | null, max: number | null, best: number[]): string | null {
  const range = players(min, max);
  if (best.length === 0) return range;
  return range === null ? `Best ${formatBest(best)}` : `${range} (best ${formatBest(best)})`;
}

/** `40–80 min`. The overall playing time stands in when a limit is missing. */
export function formatTime(min: number | null, max: number | null, playing: number | null): string | null {
  if (min !== null && max !== null && min !== max) return `${min}–${max} min`;
  const time = min !== null && max !== null ? min : (playing ?? min ?? max);
  return time === null ? null : `${time} min`;
}

/** `2.4 / 5` */
export function formatWeight(weight: number | null): string | null {
  return weight === null ? null : `${weight.toFixed(1)} / 5`;
}

/** `7.8` */
export function formatRating(rating: number | null): string | null {
  return rating === null ? null : rating.toFixed(1);
}

function players(min: number | null, max: number | null): string | null {
  if (min === null) return max === null ? null : `Up to ${max}`;
  if (max === null) return `${min}+`;
  return min === max ? `${min}` : `${min}–${max}`;
}

/** Expects ascending counts, as the API sends them. */
function formatBest(best: number[]): string {
  const consecutive = best.every((count, i) => i === 0 || count === best[i - 1] + 1);
  return best.length > 1 && consecutive ? `${best[0]}–${best[best.length - 1]}` : best.join(', ');
}
