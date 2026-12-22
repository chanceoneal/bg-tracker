import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { AppDb } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { NetworkService } from '../sync/network.service';
import { PhotosApi } from './photos-api';

const LOCK_NAME = 'bg-tracker-photos';
const PAUSE_MS = 60_000;

/**
 * Sends photo images the server doesn't have, one at a time, in one tab at a time, once each
 * photo's record has synced. The device keeps its copy after upload; it is never deleted unsent.
 */
@Injectable({ providedIn: 'root' })
export class PhotoUploader {
  private readonly api = inject(PhotosApi);
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly network = inject(NetworkService);
  private readonly injector = inject(Injector);

  /** Photos the server doesn't have yet. */
  readonly pending = liveSignal(db => db.photoUploads.count(), 0);
  /** Those whose record has reached the server, so they can be sent. */
  private readonly ready = liveSignal(db => readyIds(db).then(ids => ids.length), 0);
  private readonly running = signal(false);
  private readonly paused = signal(false);
  private started = false;

  /** Call once at app start. */
  start(): void {
    if (this.started) return;
    this.started = true;
    effect(
      () => {
        const db = this.dbs.db();
        if (!db || this.ready() === 0 || !this.allowed() || this.running() || this.paused()) return;
        untracked(() => void this.run(db));
      },
      { injector: this.injector },
    );
  }

  private allowed(): boolean {
    return this.network.online() && !this.auth.sessionExpired();
  }

  private async run(db: AppDb): Promise<void> {
    this.running.set(true);
    try {
      if (typeof navigator !== 'undefined' && navigator.locks) {
        await navigator.locks.request(LOCK_NAME, () => this.sendAll(db));
      } else {
        await this.sendAll(db);
      }
    } catch {
      // No connection, a record the server doesn't have yet, or busy: try again in a minute.
      if (this.dbs.db() === db) this.pause();
    } finally {
      this.running.set(false);
    }
  }

  private async sendAll(db: AppDb): Promise<void> {
    while (this.dbs.db() === db && this.allowed()) {
      // Read again each time: another tab may have sent some while this one waited for the lock.
      const [id] = await readyIds(db);
      if (!id) return;
      const kept = await db.photoBlobs.get(id);
      if (!kept) {
        await db.photoUploads.delete(id);
        continue;
      }
      try {
        await this.api.upload(id, kept.blob);
        await db.photoUploads.delete(id);
      } catch (err) {
        if (err instanceof HttpErrorResponse && err.status === 410) {
          // Deleted on another device before it was sent.
          await db.transaction('rw', [db.photoBlobs, db.photoUploads], async () => {
            await db.photoBlobs.delete(id);
            await db.photoUploads.delete(id);
          });
          continue;
        }
        await db.photoUploads.update(id, entry => void (entry.attempts += 1));
        throw err;
      }
    }
  }

  private pause(): void {
    this.paused.set(true);
    setTimeout(() => this.paused.set(false), PAUSE_MS);
  }
}

/** Queued photos whose record has no change waiting in the outbox, oldest first. */
async function readyIds(db: AppDb): Promise<string[]> {
  const queued = await db.photoUploads.orderBy('addedAt').toArray();
  if (queued.length === 0) return [];
  const waiting = new Set(
    (await db.outbox.toArray()).filter(entry => entry.table === 'play_photos').map(entry => entry.recordId),
  );
  return queued.map(entry => entry.id).filter(id => !waiting.has(id));
}
