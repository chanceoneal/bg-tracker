import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

/** Photos are large: give an upload on a slow connection time to finish. */
const UPLOAD_MS = 120_000;
const DOWNLOAD_MS = 60_000;

@Injectable({ providedIn: 'root' })
export class PhotosApi {
  private readonly http = inject(HttpClient);

  upload(id: string, blob: Blob): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`/api/photos/${id}`, blob, { headers: { 'content-type': 'image/jpeg' } }).pipe(timeout(UPLOAD_MS)),
    );
  }

  download(id: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`/api/photos/${id}`, { responseType: 'blob' }).pipe(timeout(DOWNLOAD_MS)));
  }
}
