import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { loginAs } from '../collection/testing';
import { DbService } from '../sync/db.service';
import { NetworkService } from '../sync/network.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { PhotoUploader } from './photo-uploader';
import { PhotosService } from './photos.service';
import { SHRINK } from './shrink';

@Component({ template: '' })
class Blank {}

const realSetTimeout = globalThis.setTimeout;

describe('photos on the device', () => {
  let http: HttpTestingController;
  let dbs: DbService;
  let photos: PhotosService;
  let online: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    localStorage.clear();
    online = signal(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', component: Blank }]),
        { provide: NetworkService, useValue: { online } },
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
        { provide: SHRINK, useValue: async () => ({ blob: new Blob(['jpeg']), width: 2000, height: 1500 }) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    dbs = TestBed.inject(DbService);
    loginAs('A');
    photos = TestBed.inject(PhotosService);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  async function tick(): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    await new Promise(resolve => realSetTimeout(resolve, 0));
  }
  async function uploads(rounds = 40): Promise<TestRequest[]> {
    for (let i = 0; i < rounds; i++) {
      const found = http.match(r => r.method === 'PUT' && r.url.startsWith('/api/photos/'));
      if (found.length) return found;
      await tick();
    }
    return [];
  }
  const expectNone = async () => expect(await uploads(20)).toEqual([]);
  /** Pretends the sync sent the photo records. */
  const synced = () => dbs.current().outbox.clear();

  it('keeps the shrunk image, its record and a queue entry, and asks to keep storage', async () => {
    const persist = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('navigator', { ...navigator, onLine: true, storage: { persisted: vi.fn().mockResolvedValue(false), persist } });
    await photos.add('play-1', new Blob(['raw']));
    const db = dbs.current();
    const [record] = await db.play_photos.toArray();
    expect(record).toMatchObject({ playId: 'play-1', width: 2000, height: 1500, bytes: 4 });
    expect(await db.photoBlobs.get(record.id)).toBeDefined();
    expect(await db.photoUploads.get(record.id)).toMatchObject({ attempts: 0 });
    expect((await db.outbox.toArray()).map(e => e.table)).toEqual(['play_photos']);
    await tick();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('removes a photo with its image and queue entry', async () => {
    await photos.add('play-1', new Blob(['raw']));
    const db = dbs.current();
    const [{ id }] = await db.play_photos.toArray();
    await photos.remove(id);
    expect(await db.play_photos.count()).toBe(0);
    expect(await db.photoBlobs.count()).toBe(0);
    expect(await db.photoUploads.count()).toBe(0);
  });

  describe('uploading', () => {
    let uploader: PhotoUploader;
    beforeEach(() => {
      uploader = TestBed.inject(PhotoUploader);
    });

    it('waits until the record has synced, then sends one at a time and keeps the image', async () => {
      await photos.add('p', new Blob(['one']));
      await photos.add('p', new Blob(['two']));
      uploader.start();
      await expectNone();
      await synced();
      const found = await uploads();
      expect(found).toHaveLength(1);
      const [first] = found;
      expect(first.request.headers.get('content-type')).toBe('image/jpeg');
      first.flush(null, { status: 204, statusText: 'No Content' });
      const [second] = await uploads();
      expect(second.request.url).not.toBe(first.request.url);
      second.flush(null, { status: 204, statusText: 'No Content' });
      await expectNone();
      const db = dbs.current();
      expect(await db.photoUploads.count()).toBe(0);
      expect(await db.photoBlobs.count()).toBe(2);
    });

    it('waits a minute after a failure and keeps the photo queued', async () => {
      await photos.add('p', new Blob(['one']));
      await synced();
      uploader.start();
      (await uploads())[0].flush({ error: 'No such photo' }, { status: 404, statusText: 'Not Found' });
      await expectNone();
      expect((await dbs.current().photoUploads.toArray())[0].attempts).toBe(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await uploads()).toHaveLength(1);
    });

    it('drops a photo deleted on another device', async () => {
      await photos.add('p', new Blob(['one']));
      await synced();
      uploader.start();
      (await uploads())[0].flush({ error: 'This photo was deleted' }, { status: 410, statusText: 'Gone' });
      await expectNone();
      const db = dbs.current();
      expect(await db.photoUploads.count()).toBe(0);
      expect(await db.photoBlobs.count()).toBe(0);
    });

    it("doesn't send while offline", async () => {
      online.set(false);
      await photos.add('p', new Blob(['one']));
      await synced();
      uploader.start();
      await expectNone();
      online.set(true);
      expect(await uploads()).toHaveLength(1);
    });

    it('holds a lock so one tab sends', async () => {
      const request = vi.fn((_name: string, work: () => Promise<void>) => work());
      vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request } });
      await photos.add('p', new Blob(['one']));
      await synced();
      uploader.start();
      (await uploads())[0].flush(null, { status: 204, statusText: 'No Content' });
      expect(request).toHaveBeenCalledWith('bg-tracker-photos', expect.any(Function));
    });
  });

  describe('showing', () => {
    it('uses the image on the device first, else downloads it once uploaded, and waits before that', async () => {
      await photos.add('p', new Blob(['mine']));
      const db = dbs.current();
      const [own] = await db.play_photos.toArray();
      // fake-indexeddb clones blobs into plain objects, so compare what can be compared.
      expect(await photos.image(own)).not.toBeNull();

      const other = { id: 'f2', playId: 'p', width: 1, height: 1, bytes: 1, takenAt: 't', updatedAt: 'u' };
      expect(await photos.image(other)).toBeNull();
      const loading = photos.image({ ...other, uploaded: 1 });
      await tick();
      const request = http.expectOne('/api/photos/f2');
      expect(request.request.responseType).toBe('blob');
      const theirs = new Blob(['theirs']);
      request.flush(theirs);
      expect(await loading).toBe(theirs);
      expect(await db.photoBlobs.get('f2')).toBeDefined();
    });
  });
});
