/** A score as typed: empty is null, otherwise a number with at most two decimals. */
export function parseScore(text: string): number | null | 'invalid' {
  const clean = text.trim().replace(',', '.').replace('−', '-');
  if (clean === '' || clean === '-') return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return 'invalid';
  // Not -0, which a lone minus and zero would give.
  return Number(clean) || 0;
}
