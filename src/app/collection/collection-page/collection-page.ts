import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, Signal, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { BggCreditComponent } from '../../games/bgg-credit';
import { formatPlayers, formatTime } from '../../games/game-page/game-format';
import { CollectionRow, SortKey, View, buildRows, sortRows } from '../collection-rows';
import { CollectionService, ListChange } from '../collection.service';
import { CollectionEntry, LISTS, ListName } from '../collection.types';
import { DetailsLoader } from '../details-loader';
import { LogPlayButtonComponent } from '../../plays/log-play-button';

const UNDO_MS = 8000;
const SAVE_FAILED = "The change couldn't be saved. Try again.";

/** `/collection?list=<view>`: the user's lists, as a table on computers and rows on phones. */
@Component({
  selector: 'app-collection-page',
  imports: [NgTemplateOutlet, RouterLink, BggCreditComponent, LogPlayButtonComponent],
  templateUrl: './collection-page.html',
})
export class CollectionPageComponent {
  private readonly collection = inject(CollectionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly progress = inject(DetailsLoader).progress;

  protected readonly lists = LISTS;
  protected readonly columns: { key: SortKey; label: string; class: string }[] = [
    { key: 'players', label: 'Players', class: '' },
    // The side menu leaves little room on narrow screens.
    { key: 'minutes', label: 'Minutes', class: 'hidden @2xl:table-cell' },
    { key: 'weight', label: 'Weight', class: 'hidden @2xl:table-cell' },
  ];

  protected readonly wide = wideScreen();
  private readonly listParam = toSignal(this.route.queryParamMap.pipe(map(params => params.get('list'))), {
    requireSync: true,
  });
  protected readonly view = computed<View>(() => {
    const param = this.listParam();
    return LISTS.find(list => list.name === param)?.name ?? (this.wide() ? 'all' : 'owned');
  });

  /** `undefined` while the device is being read. */
  private readonly data = computed(() => {
    const [entries, games] = [this.collection.entries(), this.collection.games()];
    return entries && games ? { entries, games } : undefined;
  });
  protected readonly tabs = computed(() => {
    const views: { view: View; label: string }[] = LISTS.map(({ name, label }) => ({ view: name, label }));
    if (this.wide()) views.unshift({ view: 'all', label: 'All' });
    return views.map(tab => ({ ...tab, count: this.rowsOf(tab.view)?.length }));
  });
  protected readonly rows = computed(() => this.rowsOf(this.view()));

  protected readonly filter = signal('');
  protected readonly sort = signal<{ key: SortKey; descending: boolean }>({ key: 'name', descending: false });
  protected readonly shown = computed(() => {
    const needle = this.filter().trim().toLowerCase();
    const rows = (this.rows() ?? []).filter(row => row.name.toLowerCase().includes(needle));
    // Phones have no column headings to sort by.
    const { key, descending } = this.wide() ? this.sort() : { key: 'name' as const, descending: false };
    return sortRows(rows, key, descending);
  });
  protected readonly emptyList = computed(() => LISTS.find(list => list.name === this.view() && list.name !== 'owned')?.label);

  protected readonly undoable = signal<{ text: string; change: ListChange } | null>(null);
  protected readonly error = signal('');
  protected readonly brokenImages = signal<ReadonlySet<string>>(new Set());
  private undoTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.undoTimer));
  }

  protected open(view: View): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { list: view }, replaceUrl: true });
  }

  protected sortBy(key: SortKey): void {
    this.sort.update(sort => ({ key, descending: sort.key === key && !sort.descending }));
  }

  protected direction(key: SortKey): 'ascending' | 'descending' | null {
    const sort = this.sort();
    if (sort.key !== key) return null;
    return sort.descending ? 'descending' : 'ascending';
  }

  protected async toggle(row: CollectionRow, list: ListName, box: HTMLInputElement): Promise<void> {
    const on = box.checked;
    this.error.set('');
    try {
      const { bggId, name, kind } = row;
      const change = await this.collection.set({ bggId, name, kind }, list, on);
      if (this.leavesView(row.bggId, change)) this.offerUndo(row.name, list, on, change);
      else this.hideUndo();
    } catch {
      box.checked = !on;
      this.error.set(SAVE_FAILED);
    }
  }

  protected async undo(change: ListChange): Promise<void> {
    this.hideUndo();
    try {
      await this.collection.undo(change);
    } catch {
      this.error.set(SAVE_FAILED);
    }
  }

  protected players(row: CollectionRow): string | null {
    return formatPlayers(row.minPlayers, row.maxPlayers, []);
  }

  protected time(row: CollectionRow): string | null {
    return formatTime(row.minTime, row.maxTime, row.playingTime);
  }

  protected cell(row: CollectionRow, key: SortKey): string {
    const text = key === 'players' ? this.players(row) : key === 'minutes' ? this.time(row)?.replace(' min', '') : row.weight?.toFixed(1);
    return text ?? '–';
  }

  protected expansions(row: CollectionRow): string {
    return row.expansionCount === 0 ? '' : `+${row.expansionCount} ${row.expansionCount === 1 ? 'expansion' : 'expansions'}`;
  }

  protected details(row: CollectionRow): string {
    const players = this.players(row);
    return [players && `${players} ${players === '1' ? 'player' : 'players'}`, this.time(row), this.expansions(row)]
      .filter(part => part)
      .join(' · ');
  }

  protected imageFailed(url: string): void {
    this.brokenImages.update(broken => new Set(broken).add(url));
  }

  private rowsOf(view: View): CollectionRow[] | undefined {
    const data = this.data();
    return data && buildRows(data.entries, data.games, view);
  }

  /** Whether the game has no row in this list once the change is made. The live lists may not show it yet. */
  private leavesView(bggId: number, change: ListChange): boolean {
    const data = this.data();
    if (!data) return false;
    const entries = new Map<string, CollectionEntry>(data.entries.map(entry => [entry.id, entry]));
    for (const entry of change.added) entries.set(entry.id, entry);
    for (const entry of change.removed) entries.delete(entry.id);
    return !buildRows([...entries.values()], data.games, this.view()).some(row => row.bggId === bggId);
  }

  private offerUndo(name: string, list: ListName, on: boolean, change: ListChange): void {
    const label = LISTS.find(l => l.name === list)!.label;
    clearTimeout(this.undoTimer);
    this.undoable.set({ text: on ? `Moved ${name} to ${label}.` : `Removed ${name} from ${label}.`, change });
    this.undoTimer = setTimeout(() => this.undoable.set(null), UNDO_MS);
  }

  private hideUndo(): void {
    clearTimeout(this.undoTimer);
    this.undoable.set(null);
  }
}

/** Whether the screen has the side menu (`nav:` in `src/styles.css`). Call in an injection context. */
function wideScreen(): Signal<boolean> {
  const query = window.matchMedia('(min-width: 47.5rem)');
  const wide = signal(query.matches);
  const update = () => wide.set(query.matches);
  query.addEventListener('change', update);
  inject(DestroyRef).onDestroy(() => query.removeEventListener('change', update));
  return wide.asReadonly();
}
