import { UrlMatcher } from '@angular/router';

/**
 * `/play/:id`, `/play/:id/scores` and `/play/:id/finish`: one route, so the screen and what was chosen
 * on it stay while the steps change. `step` is missing on the first.
 */
export const playFlowMatcher: UrlMatcher = segments => {
  const [play, id, step] = segments;
  if (segments.length < 2 || segments.length > 3 || play.path !== 'play') return null;
  if (step && step.path !== 'scores' && step.path !== 'finish') return null;
  return { consumed: segments, posParams: { id, ...(step && { step }) } };
};
