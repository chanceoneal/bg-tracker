import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { BackNavigation } from '../../shell/back-navigation';
import { PageTitle } from '../../shell/page-title';
import { liveSignal } from '../../sync/live-signal';
import { PlaysService } from '../plays.service';
import { ScoreInputComponent } from '../editors/score-input';
import { RowKind, SCORINGS, SheetOption, SheetRow, SheetScoring, Scoresheet } from '../play.types';
import { MAX_LABEL, MAX_OPTIONS, MAX_ROUNDS, MAX_ROWS, SheetContent, changeRows, cleanRow, fixNeeds, hasRounds, localId, needFor, newRow, problemWith, rowText } from '../scoresheet';
import { ScoresheetsService, SheetGame } from '../scoresheets.service';
import { SheetOffersComponent } from '../sheet-offers';
import { ui } from '../ui';

const KINDS: { value: RowKind; label: string }[] = [
  { value: 'number', label: 'Points, typed in' },
  { value: 'count', label: 'Points per item' },
  { value: 'choice', label: 'Set choices' },
  { value: 'tiebreak', label: 'Tie-breaker' },
];

/**
 * `/games/:bggId/scoresheet` and `/games/p/:id/scoresheet`: the rows a game is scored with. Nothing
 * is saved until Save. `?play=<playId>` is the play it was opened from, which gets the changes too.
 */
@Component({
  selector: 'app-scoresheet-page',
  imports: [RouterLink, ScoreInputComponent, SheetOffersComponent],
  templateUrl: './scoresheet-page.html',
})
export class ScoresheetPageComponent {
  private readonly sheets = inject(ScoresheetsService);
  private readonly plays = inject(PlaysService);
  private readonly back = inject(BackNavigation);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly ui = ui;
  protected readonly icon =
    'grid size-10 flex-none cursor-pointer place-items-center rounded-lg text-gray-500 hover:bg-gray-100 disabled:cursor-default ' +
    'disabled:opacity-30 dark:text-gray-400 dark:hover:bg-gray-700';
  protected readonly kinds = KINDS;
  protected readonly scorings = SCORINGS.filter((s): s is { value: SheetScoring; label: string } => s.value !== 'none');
  protected readonly maxLabel = MAX_LABEL;
  protected readonly maxOptions = MAX_OPTIONS;
  protected readonly maxRows = MAX_ROWS;
  protected readonly maxRounds = MAX_ROUNDS;
  protected readonly rowText = rowText;

  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly playId = toSignal(this.route.queryParamMap.pipe(map(p => p.get('play'))), { requireSync: true });
  protected readonly game = computed<SheetGame>(() => {
    const [bggId, placeholderId] = [this.params().get('bggId'), this.params().get('id')];
    return bggId !== null ? { bggId: Number(bggId), placeholderId: null } : { bggId: null, placeholderId };
  });
  /** Names of games by address, so the title needs no request. */
  private readonly names = liveSignal(
    async db => ({
      games: new Map((await db.games.toArray()).map(g => [g.bggId, g])),
      placeholders: new Map((await db.placeholder_games.toArray()).map(p => [p.id, p.name])),
    }),
    null,
  );
  protected readonly name = computed(() => {
    const { bggId, placeholderId } = this.game();
    const play = this.plays.history().find(p => (bggId !== null ? p.bggId === bggId : p.placeholderId === placeholderId));
    const known = bggId !== null ? this.names()?.games.get(bggId)?.name : this.names()?.placeholders.get(placeholderId!);
    return known ?? play?.gameName ?? null;
  });
  /** The base games an expansion's rows belong to. */
  protected readonly bases = computed(() => {
    const game = this.names()?.games.get(this.game().bggId ?? 0);
    return game?.kind === 'expansion' ? game.baseGames : [];
  });

  protected readonly loaded = computed(() => this.sheets.loaded());
  protected readonly saved = computed(() => this.sheets.find(this.game()));
  protected readonly rows = signal<SheetRow[]>([]);
  protected readonly rounds = signal(1);
  protected readonly hasRounds = computed(() => hasRounds({ rows: this.rows() }));
  protected readonly scoring = signal<SheetScoring>('highest');
  protected readonly open = signal<string | null>(null);
  protected readonly dirty = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** A number was refused and its field shows the old one again: Save mustn't quietly save that. */
  private refused = false;
  private filledFor: string | null = null;
  private filledWith: Scoresheet | null = null;

  constructor() {
    inject(PageTitle).follow(computed(() => (this.name() ? `${this.name()} scoresheet` : null)));

    // Follows the saved sheet until something is changed here: a save or sync can still be arriving when
    // the page opens, but mustn't replace what is being typed.
    effect(() => {
      const key = JSON.stringify(this.game());
      const plays = this.plays.plays();
      const saved = this.saved();
      if (!this.loaded() || plays === undefined) return;
      const won = plays.find(p => p.id === this.playId())?.scoring;
      untracked(() => {
        const opened = this.filledFor !== key;
        if (!opened && (this.dirty() || this.busy() || saved === this.filledWith)) return;
        this.filledFor = key;
        this.filledWith = saved;
        this.rows.set(saved?.rows ?? [newRow()]);
        this.rounds.set(saved?.rounds ?? 1);
        this.scoring.set(saved?.scoring ?? (won && won !== 'none' ? won : 'highest'));
        this.dirty.set(false);
        this.error.set('');
        if (opened) this.open.set(null);
      });
    });
  }

  /** Whether the screen may be left: always, unless there are changes the user wants to keep. */
  canLeave(): boolean {
    return !this.dirty() || confirm('Leave without saving the scoresheet?');
  }

  protected setScoring(scoring: SheetScoring): void {
    this.scoring.set(scoring);
    this.dirty.set(true);
  }

  protected add(): void {
    this.rows.update(rows => [...rows, newRow()]);
    this.dirty.set(true);
    // The new row's name field, once it is on the page.
    setTimeout(() => document.getElementById(`row-${this.rows().at(-1)!.id}`)?.focus());
  }

  /**
   * `fields` gets the row as it is now: the one on the page is older when a number typed just before
   * this was saved by the same tap.
   */
  protected change({ id }: SheetRow, fields: Partial<SheetRow> | ((row: SheetRow) => Partial<SheetRow>)): void {
    this.rows.update(rows => fixNeeds(rows.map(r => (r.id === id ? { ...r, ...(typeof fields === 'function' ? fields(r) : fields) } : r)), rows));
    this.changed();
  }

  private changed(): void {
    this.dirty.set(true);
    this.error.set('');
    this.refused = false;
  }

  protected setRounds(rounds: number): void {
    this.rounds.set(rounds);
    this.changed();
  }

  protected badRounds(): void {
    this.refuse(`The number of rounds is a whole number from 1 to ${MAX_ROUNDS}.`);
  }

  /** The rows this one can be linked to. */
  protected others(row: SheetRow): SheetRow[] {
    return this.rows().filter(r => r.id !== row.id);
  }

  protected needed(row: SheetRow): SheetRow | undefined {
    return this.rows().find(r => r.id === row.needs?.rowId);
  }

  protected setNeed(row: SheetRow, event: Event): void {
    const needed = this.rows().find(r => r.id === this.text(event));
    this.change(row, { needs: needed ? needFor(needed) : null });
  }

  protected setAtLeast(row: SheetRow, atLeast: number): void {
    this.change(row, ({ needs }) => ({ needs: needs && { ...needs, atLeast } }));
  }

  protected toggleNeeded(row: SheetRow, option: SheetOption): void {
    this.change(row, ({ needs }) => ({
      needs: needs && { ...needs, options: needs.options.includes(option.id) ? needs.options.filter(id => id !== option.id) : [...needs.options, option.id] },
    }));
  }

  protected setKind(row: SheetRow, event: Event): void {
    const kind = (event.target as HTMLSelectElement).value as RowKind;
    this.change(row, ({ options, points }) => ({
      kind,
      options: kind === 'choice' && options.length === 0
        ? [{ id: localId(), label: 'No', points: 0 }, { id: localId(), label: 'Yes', points: 1 }]
        : options,
      points: kind === 'count' ? (points ?? 1) : points,
    }));
  }

  protected text(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected setOption(row: SheetRow, option: SheetOption, fields: Partial<SheetOption>): void {
    this.change(row, ({ options }) => ({ options: options.map(o => (o.id === option.id ? { ...o, ...fields } : o)) }));
  }

  protected addOption(row: SheetRow): void {
    this.change(row, ({ options }) => ({ options: [...options, { id: localId(), label: '', points: 0 }] }));
  }

  protected removeOption(row: SheetRow, option: SheetOption): void {
    this.change(row, ({ options }) => ({ options: options.filter(o => o.id !== option.id) }));
  }

  protected badPoints(): void {
    this.refuse('Points are numbers with at most two decimals.');
  }

  private refuse(why: string): void {
    this.error.set(why);
    this.refused = true;
  }

  protected move(index: number, by: -1 | 1): void {
    this.rows.update(rows => {
      const next = [...rows];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });
    this.dirty.set(true);
  }

  protected remove(row: SheetRow): void {
    this.rows.update(rows => fixNeeds(rows.filter(r => r.id !== row.id), rows));
    this.dirty.set(true);
  }

  /** Puts a friend's rows on the screen, to check and save. */
  protected use(content: SheetContent): void {
    if (this.rows().some(r => r.name.trim()) && !confirm('Replace the rows here with these?')) return;
    this.rows.set(content.rows);
    this.rounds.set(content.rounds ?? 1);
    this.scoring.set(content.scoring);
    this.changed();
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    if (this.refused) {
      // The message is on the screen; saving again accepts the number the field went back to.
      this.refused = false;
      return;
    }
    // A row added and never filled in isn't worth complaining about, unless another one needs it.
    const linked = new Set(this.rows().map(r => r.needs?.rowId));
    const rows = this.rows().filter(r => r.name.trim() || r.kind !== 'number' || linked.has(r.id)).map(cleanRow);
    const problem = problemWith(rows);
    this.error.set(problem);
    if (problem) return;
    const play = this.plays.plays()?.find(p => p.id === this.playId());
    const lost = play?.sheet ? changeRows(play.sheet, rows).lost : [];
    if (lost.length > 0 && !confirm(`Scores already entered for ${lost.join(', ')} don’t fit the changed scoresheet and will be removed from this play. Save anyway?`)) return;
    this.busy.set(true);
    try {
      await this.sheets.save(this.game(), { scoring: this.scoring(), rows, rounds: this.rounds() }, this.playId());
      this.dirty.set(false);
      await this.leave();
    } catch {
      this.error.set('The scoresheet couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async delete(): Promise<void> {
    const saved = this.saved();
    if (this.busy() || !saved || !confirm('Delete this scoresheet? Plays already scored with it keep theirs.')) return;
    this.busy.set(true);
    try {
      await this.sheets.remove(saved);
      this.dirty.set(false);
      await this.leave();
    } catch {
      this.error.set('The scoresheet couldn’t be deleted. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  /** Back to the play's scores, or the game. */
  protected async leave(): Promise<void> {
    const play = this.plays.plays()?.find(p => p.id === this.playId());
    const { bggId, placeholderId } = this.game();
    if (play?.status === 'in_progress') {
      // Not a new page: from the scores, back must lead to the timer.
      this.back.back(`/play/${play.id}/scores`);
    } else if (play) {
      await this.router.navigate(['/plays', play.id], { replaceUrl: true });
    } else {
      await this.router.navigate(bggId !== null ? ['/games', bggId] : ['/games/p', placeholderId], { replaceUrl: true });
    }
  }
}
