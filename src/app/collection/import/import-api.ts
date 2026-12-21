import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

import { Preview } from './import-plan';

/** A request without an answer for this long counts as failed. */
const ANSWER_MS = 30_000;

@Injectable({ providedIn: 'root' })
export class ImportApi {
  private readonly http = inject(HttpClient);

  /** BoardGameGeek prepares a collection in the background; ask again after `'preparing'`. */
  async preview(username: string): Promise<Preview | 'preparing'> {
    const request = this.http
      .post<Preview>('/api/collection/import-preview', { username }, { observe: 'response' })
      .pipe(timeout(ANSWER_MS));
    const response = await firstValueFrom(request);
    return response.status === 202 ? 'preparing' : response.body!;
  }
}
