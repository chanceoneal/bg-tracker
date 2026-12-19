import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TimeoutError } from 'rxjs';

import { BggCreditComponent } from '../../games/bgg-credit';
import { AuthService } from '../../services/auth.service';
import { AppDb } from '../../sync/app-db';
import { DbService } from '../../sync/db.service';
import { NetworkService } from '../../sync/network.service';
import { SyncEngine } from '../../sync/sync-engine';
import { CollectionService } from '../collection.service';
import { LISTS } from '../collection.types';
import { entryId } from '../entry-id';
import { ImportApi } from './import-api';
import { ImportPlan, ImportRow, Preview, planImport } from './import-plan';

const ASK_AGAIN_MS = 5000;
const GIVE_UP_MS = 2 * 60 * 1000;

type Phase =
  | { kind: 'form'; message?: string; needsLogin?: boolean }
  | { kind: 'finding' }
  | { kind: 'review'; plan: ImportPlan };
type Section = { name: string; hint: string; rows: ImportRow[] };

/** `/collection/import`: reads a BoardGameGeek collection and adds what the user ticks. */
@Component({
  selector: 'app-import-page',
  imports: [RouterLink, BggCreditComponent],
  templateUrl: './import-page.html',
})
export class ImportPageComponent {
  private readonly api = inject(ImportApi);
  private readonly auth = inject(AuthService);
  private readonly collection = inject(CollectionService);
  private readonly dbs = inject(DbService);
  private readonly engine = inject(SyncEngine);
  private readonly router = inject(Router);
  protected readonly online = inject(NetworkService).online;

  protected readonly linkClass = 'min-h-11 cursor-pointer text-[13px] font-semibold text-blue-600 dark:text-blue-400';
  protected readonly username = signal('');
  protected readonly phase = signal<Phase>({ kind: 'form' });
  protected readonly ticked = signal<ReadonlySet<ImportRow>>(new Set());
  protected readonly saving = signal(false);
  protected readonly error = signal('');

  protected readonly sections = computed<Section[]>(() => {
    const phase = this.phase();
    if (phase.kind !== 'review') return [];
    return [
      { name: 'New', hint: '', rows: phase.plan.fresh },
      { name: 'Removed before', hint: 'You took these off your lists. Tick any you want back.', rows: phase.plan.removedBefore },
    ].filter(section => section.rows.length > 0);
  });
  /** A game can be ticked in both sections. */
  protected readonly tickedGames = computed(() => new Set([...this.ticked()].map(row => row.game.bggId)).size);

  /** Raised to make the search in progress give up quietly. */
  private run = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop());
    void this.dbs
      .db()
      ?.meta.get('bggUsername')
      .then(stored => {
        if (typeof stored?.value === 'string' && this.username() === '') this.username.set(stored.value);
      })
      .catch(() => {});
  }

  protected async find(): Promise<void> {
    const username = this.username().trim();
    const db = this.dbs.db();
    if (!username || !db) return;
    this.stop();
    const run = this.run;
    this.phase.set({ kind: 'finding' });
    this.timers.push(
      setTimeout(() => this.backToForm('BoardGameGeek is taking longer than usual. Try again in a few minutes.'), GIVE_UP_MS),
    );
    try {
      await db.meta.put({ key: 'bggUsername', value: username });
      // So the lists on this device are current. A sync that fails doesn't matter: see pendingRemovals.
      await this.engine.runNow();
      for (;;) {
        if (run !== this.run) return;
        const preview = await this.api.preview(username);
        if (run !== this.run) return;
        if (preview !== 'preparing') {
          const plan = planImport(preview, await db.collection_entries.toArray(), await this.pendingRemovals(db, preview));
          if (run === this.run) this.review(preview, plan);
          return;
        }
        await new Promise<void>(resolve => this.timers.push(setTimeout(resolve, ASK_AGAIN_MS)));
      }
    } catch (error) {
      if (run === this.run) this.fail(error);
    }
  }

  protected cancel(): void {
    this.backToForm();
  }

  protected toggle(row: ImportRow): void {
    this.ticked.update(ticked => {
      const next = new Set(ticked);
      if (!next.delete(row)) next.add(row);
      return next;
    });
  }

  protected tickAll(rows: ImportRow[], on: boolean): void {
    this.ticked.update(ticked => new Set(on ? [...ticked, ...rows] : [...ticked].filter(row => !rows.includes(row))));
  }

  protected async add(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.collection.addAll([...this.ticked()].flatMap(({ game, lists }) => lists.map(list => ({ game, list }))));
      // Replaces this screen in the history: Back shouldn't offer the same import again.
      await this.router.navigateByUrl('/collection', { replaceUrl: true });
    } catch {
      this.error.set("The games couldn't be added. Try again.");
    } finally {
      this.saving.set(false);
    }
  }

  protected listNames(row: ImportRow): string {
    return LISTS.filter(list => row.lists.includes(list.name)).map(list => list.label).join(', ');
  }

  private review(preview: Preview, plan: ImportPlan): void {
    if (preview.games.length === 0) {
      this.backToForm('This BoardGameGeek collection has no games to import.');
    } else if (plan.fresh.length + plan.removedBefore.length === 0) {
      this.backToForm('Your lists already have everything from BoardGameGeek.');
    } else {
      this.stop();
      this.error.set('');
      this.ticked.set(new Set(plan.fresh));
      this.phase.set({ kind: 'review', plan });
    }
  }

  /** Removals the server hasn't heard of. The outbox holds only their IDs, so compare with the preview's. */
  private async pendingRemovals(db: AppDb, preview: Preview): Promise<Preview['removed']> {
    const outbox = await db.outbox.toArray();
    const removed = new Set(
      outbox.filter(entry => entry.table === 'collection_entries' && entry.op === 'delete').map(entry => entry.recordId),
    );
    const userId = this.auth.user()?.id;
    if (removed.size === 0 || !userId) return [];
    const places = preview.games.flatMap(({ bggId, lists }) => lists.map(list => ({ bggId, list })));
    const ids = await Promise.all(places.map(({ bggId, list }) => entryId(userId, bggId, list)));
    return places.filter((_place, i) => removed.has(ids[i]));
  }

  private fail(error: unknown): void {
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.stop();
      this.phase.set({ kind: 'form', needsLogin: true });
      return;
    }
    if (error instanceof TimeoutError || (error instanceof HttpErrorResponse && error.status === 0)) {
      this.backToForm("The server couldn't be reached. Check your connection and try again.");
      return;
    }
    const message: unknown = error instanceof HttpErrorResponse ? error.error?.error : null;
    this.backToForm(typeof message === 'string' ? message : 'The import failed. Try again shortly.');
  }

  private backToForm(message?: string): void {
    this.stop();
    this.phase.set({ kind: 'form', message });
  }

  private stop(): void {
    this.run++;
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }
}
