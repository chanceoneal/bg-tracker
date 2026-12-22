import { Injectable, Signal, inject } from '@angular/core';

import { PlayPhoto, SharedPhoto } from '../plays/play.types';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { SyncStore } from '../sync/sync-store';
import { PhotosApi } from './photos-api';
import { SHRINK } from './shrink';

/**
 * Board photos. The shrunk image stays in `photoBlobs`, its record syncs as `play_photos`, and
 * `PhotoUploader` sends the image once the record has reached the server.
 */
@Injectable({ providedIn: 'root' })
export class PhotosService {
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);
  private readonly api = inject(PhotosApi);
  private readonly shrink = inject(SHRINK);
  private persistAsked = false;

  /** A play's photos, oldest first. Call in an injection context. */
  photos(playId: string): Signal<PlayPhoto[]> {
    return liveSignal(async db => (await db.play_photos.where('playId').equals(playId).toArray()).sort(byTaken), []);
  }

  async add(playId: string, file: Blob): Promise<void> {
    // Shrink before the transaction: Dexie ends a transaction that waits on anything else.
    const { blob, width, height } = await this.shrink(file);
    const db = this.dbs.current();
    const id = crypto.randomUUID();
    const now = new Date();
    await db.transaction('rw', [db.play_photos, db.photoBlobs, db.photoUploads, db.outbox], async () => {
      await db.photoBlobs.put({ id, blob });
      await db.photoUploads.put({ id, addedAt: now.getTime(), attempts: 0 });
      if (this.dbs.db() !== db) throw new Error('The user changed while saving');
      await this.store.upsert('play_photos', { id, playId, width, height, bytes: blob.size, takenAt: now.toISOString() });
    });
    void this.askToPersist();
  }

  async remove(id: string): Promise<void> {
    const db = this.dbs.current();
    await db.transaction('rw', [db.play_photos, db.photoBlobs, db.photoUploads, db.outbox], async () => {
      await db.photoBlobs.delete(id);
      await db.photoUploads.delete(id);
      await this.store.remove('play_photos', id);
    });
  }

  /** The image: from the device, else downloaded once the server has it. Null until it is uploaded. */
  async image(photo: SharedPhoto): Promise<Blob | null> {
    const db = this.dbs.current();
    const kept = await db.photoBlobs.get(photo.id);
    if (kept) return kept.blob;
    if (!photo.uploaded) return null;
    const blob = await this.api.download(photo.id);
    if (this.dbs.db() === db) await db.photoBlobs.put({ id: photo.id, blob });
    return blob;
  }

  /** Asks the browser once per session not to clear the device database under storage pressure. */
  private async askToPersist(): Promise<void> {
    if (this.persistAsked) return;
    this.persistAsked = true;
    try {
      if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
    } catch {
      // The browser decides; photos still upload as soon as they can.
    }
  }
}

const byTaken = (a: PlayPhoto, b: PlayPhoto) => a.takenAt.localeCompare(b.takenAt);
