import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { of } from 'rxjs';

import { Night } from '../app/nights/night.types';

/** Test helper: answers `/api/nights`, which is part of every sync, with whatever `nights` holds. */
export const openOnServer: { nights: Night[]; reads: number } = { nights: [], reads: 0 };
export const answerNights: HttpInterceptorFn = (req, next) => {
  if (req.url !== '/api/nights') return next(req);
  openOnServer.reads++;
  return of(new HttpResponse({ status: 200, body: { nights: structuredClone(openOnServer.nights) } }));
};
