import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { loginAs, makeGame } from '../collection/testing';
import { Placeholders } from '../games/placeholders';
import { DbService } from '../sync/db.service';
import { NetworkService } from '../sync/network.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { Play, SharedPlay } from './play.types';
import { PlayFlowComponent } from './play-flow/play-flow';
import { playFlowMatcher } from './play-flow/play-flow-matcher';
import { PlayPageComponent } from './play-page/play-page';
import { PlaysService } from './plays.service';
import { newRow } from './scoresheet';
import { ScoresheetPageComponent } from './scoresheet-page/scoresheet-page';
import { ScoresheetsService } from './scoresheets.service';

@Component({ template: '' })
class Blank {}

describe('scoresheets on the device', () => {
  let dbs: DbService;
  let plays: PlaysService;
  let sheets: ScoresheetsService;
  let http: HttpTestingController;
  const game = { bggId: 7, placeholderId: null };
  const birds = { ...newRow('Birds'), id: 'birds' };
  const eggs = { ...newRow('Eggs'), id: 'eggs', optional: true };
  const hand = { ...newRow('Points'), id: 'hand', perRound: true };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'games/:bggId', component: Blank },
          { path: 'games/:bggId/scoresheet', component: ScoresheetPageComponent, canDeactivate: [(page: ScoresheetPageComponent) => page.canLeave()] },
          { path: 'games/p/:id/scoresheet', component: ScoresheetPageComponent },
          { path: 'play', component: Blank },
          { matcher: playFlowMatcher, component: PlayFlowComponent },
          { path: 'plays/:id', component: PlayPageComponent },
        ]),
        { provide: NetworkService, useValue: { online: signal(true) } },
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    loginAs('A');
    dbs = TestBed.inject(DbService);
    plays = TestBed.inject(PlaysService);
    sheets = TestBed.inject(ScoresheetsService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  const stored = (id: string) => dbs.current().plays.get(id) as Promise<Play>;
  const answer = (list: object[]) => http.match(r => r.url.startsWith('/api/friends/scoresheets/')).forEach(r => r.flush({ sheets: list }));

  async function open(url: string) {
    // The app does this on its first navigation; Back needs it.
    TestBed.inject(Router).setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create(url);
    const el = () => harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 6; i++) {
        await harness.fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const button = (text: string) =>
      [...el().querySelectorAll<HTMLElement>('button, a')].find(b => b.textContent!.replace(/\s+/g, ' ').trim() === text || b.getAttribute('aria-label') === text);
    const tap = async (text: string) => {
      const target = button(text);
      if (!target) throw new Error(`No button "${text}" in: ${el().textContent}`);
      target.click();
      await settle();
    };
    const field = (label: string) => el().querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
    const type = async (label: string, value: string, event = 'change') => {
      field(label)!.value = value;
      field(label)!.dispatchEvent(new Event(event));
      await settle();
    };
    return { el, settle, button, tap, field, type };
  }

  async function withSam(): Promise<string> {
    const id = await plays.start({ bggId: 7 }, 'Wingspan');
    await plays.update(id, p => ({ ...p, players: [...p.players, { id: 'sam', guestId: null, isMe: false, name: 'Sam', score: null, team: null, won: false }] }));
    return id;
  }

  it('makes a sheet from the scores and goes back to them', async () => {
    const id = await withSam();
    const screen = await open(`/play/${id}/scores`);
    answer([]);
    await screen.tap('Make a scoresheet');
    expect(TestBed.inject(Router).url).toBe(`/games/7/scoresheet?play=${id}`);
    await screen.type('Name of row 1', 'Birds', 'input');
    await screen.tap('Add a row');
    await screen.type('Name of row 2', 'Eggs', 'input');
    await screen.tap('Settings of Eggs');
    const kind = screen.el().querySelector('select')!;
    kind.value = 'count';
    kind.dispatchEvent(new Event('change'));
    await screen.settle();
    await screen.type('Points for each of Eggs', '2');
    await screen.tap('Save scoresheet');
    expect(TestBed.inject(Router).url).toContain(`/play/${id}`);
    await screen.type('Birds, A', '10');
    await screen.type('Eggs, A', '3');
    await screen.type('Birds, Sam', '-4');
    expect((await stored(id)).players.map(p => p.score)).toEqual([16, -4]);
    await screen.tap('Next');
    expect(screen.button('A')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('refuses a sheet without names and asks before leaving it unsaved', async () => {
    const screen = await open('/games/7/scoresheet');
    await screen.tap('Save scoresheet');
    expect(screen.el().querySelector('[role="alert"]')!.textContent).toContain('at least one row');
    await screen.type('Name of row 1', 'Birds', 'input');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await screen.tap('Cancel');
    expect(confirm).toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/games/7/scoresheet');
  });

  it('plays Ra: three rounds, and Niles that only score with a Flood', async () => {
    const id = await plays.start({ bggId: 7 }, 'Ra');
    const screen = await open(`/games/7/scoresheet?play=${id}`);
    await screen.type('Number of rounds', '31');
    expect(screen.el().querySelector('[role="alert"]')!.textContent).toContain('from 1 to 30');
    expect(screen.field('Number of rounds')!.value).toBe('1');
    await screen.type('Number of rounds', '3');
    const everyRound = async () => {
      const box = [...screen.el().querySelectorAll('label')].find(l => l.textContent!.includes('every round'))!.querySelector('input')!;
      box.click();
      await screen.settle();
    };
    await screen.type('Name of row 1', 'Flood', 'input');
    await screen.tap('Settings of Flood');
    await everyRound();
    await screen.tap('Add a row');
    await screen.type('Name of row 2', 'Nile', 'input');
    await screen.tap('Settings of Nile');
    await everyRound();
    const need = screen.el().querySelector<HTMLSelectElement>('[aria-label="Row that Nile needs to score"]')!;
    need.value = need.options[1].value;
    need.dispatchEvent(new Event('change'));
    await screen.settle();
    expect(screen.field('Least Flood for Nile to score')!.value).toBe('1');
    await screen.tap('Save scoresheet');

    expect(screen.field('Nile, round 3, A')).not.toBeNull();
    await screen.type('Nile, round 1, A', '4');
    expect((await stored(id)).players[0].score).toBe(0);
    expect(screen.el().querySelector('table')!.textContent).toContain('Only if Flood is at least 1');
    await screen.type('Flood, round 1, A', '2');
    expect((await stored(id)).players[0].score).toBe(6);
    expect(screen.el().querySelector('table')!.textContent).not.toContain('Only if');
  });

  it('keeps rounds added during a play when only the rows change', async () => {
    await sheets.save(game, { scoring: 'highest', rows: [hand], rounds: 3 });
    const id = await plays.start({ bggId: 7 }, 'Ra');
    const screen = await open(`/play/${id}/scores`);
    await screen.tap('Add round');
    await sheets.save(game, { scoring: 'highest', rows: [{ ...hand, name: 'Tiles' }], rounds: 3 }, id);
    expect((await stored(id)).sheet!.rounds).toBe(4);
    await sheets.save(game, { scoring: 'highest', rows: [hand], rounds: 6 }, id);
    expect((await stored(id)).sheet!.rounds).toBe(6);
  });

  describe('the points of set choices', () => {
    const road = { ...newRow('Road'), id: 'road', kind: 'choice' as const, options: [{ id: 'n', label: 'No', points: 0 }, { id: 'y', label: 'Yes', points: 1 }] };
    const options = async () => (await dbs.current().scoresheets.toArray())[0].rows[0].options.map(o => o.points);
    const yes = 'Points for choice 2 of Road';

    async function openRoad() {
      await sheets.save(game, { scoring: 'highest', rows: [road] });
      const screen = await open('/games/7/scoresheet');
      await screen.tap('Settings of Road');
      // Typed, with the field still focused: on an iPhone, tapping a button doesn't take the focus.
      const typing = (label: string, value: string) => {
        screen.field(label)!.dispatchEvent(new Event('focus'));
        screen.field(label)!.value = value;
      };
      return { ...screen, typing };
    }

    it('are saved when Save is tapped while the field has the focus', async () => {
      const screen = await openRoad();
      screen.typing(yes, '5');
      await screen.tap('Save scoresheet');
      expect(await options()).toEqual([0, 5]);
    });

    it('stay when another choice is added or deleted straight after typing', async () => {
      const screen = await openRoad();
      screen.typing(yes, '5');
      await screen.tap('Add a choice');
      expect(screen.field(yes)!.value).toBe('5');
      screen.typing(yes, '6');
      await screen.tap('Delete choice 3 of Road');
      await screen.tap('Save scoresheet');
      expect(await options()).toEqual([0, 6]);
    });

    it('show the 0 that an emptied field stands for', async () => {
      const screen = await openRoad();
      await screen.type('Points for choice 1 of Road', '');
      expect(screen.field('Points for choice 1 of Road')!.value).toBe('0');
    });

    it('aren’t saved as the old ones when what was typed is refused', async () => {
      const screen = await openRoad();
      screen.typing(yes, '5 pts');
      await screen.tap('Save scoresheet');
      expect(TestBed.inject(Router).url).toBe('/games/7/scoresheet');
      expect(screen.el().querySelector('[role="alert"]')!.textContent).toContain('Points are numbers');
      await screen.type(yes, '5');
      await screen.tap('Save scoresheet');
      expect(await options()).toEqual([0, 5]);
    });
  });

  it('starts a play the way the sheet is won, and leaves the play without a copy until something is entered', async () => {
    await sheets.save(game, { scoring: 'lowest', rows: [birds] });
    const id = await plays.start({ bggId: 7 }, 'Wingspan');
    expect(await stored(id)).toMatchObject({ scoring: 'lowest', sheet: null });
    const screen = await open(`/play/${id}/scores`);
    expect(screen.field('Birds, A')).not.toBeNull();
    expect((await stored(id)).sheet).toBeNull();
    await screen.type('Birds, A', '3');
    expect((await stored(id)).sheet).toMatchObject({ rounds: 1, rows: [birds] });
  });

  it('starts from how the play is won, and changes that while the play has no scores', async () => {
    const id = await withSam();
    await plays.update(id, p => ({ ...p, scoring: 'lowest' }));
    await vi.waitFor(() => expect(plays.inProgress()[0]?.scoring).toBe('lowest'));
    const screen = await open(`/games/7/scoresheet?play=${id}`);
    expect(screen.button('Lowest')!.getAttribute('aria-pressed')).toBe('true');
    await screen.type('Name of row 1', 'Birds', 'input');
    await screen.tap('Teams');
    await screen.tap('Save scoresheet');
    expect(await stored(id)).toMatchObject({ scoring: 'teams', players: [{ team: 'Team 1' }, { team: 'Team 2' }] });
    await screen.type('Birds, A', '3');
    await sheets.save(game, { scoring: 'highest', rows: [birds] }, id);
    expect((await stored(id)).scoring).toBe('teams');
  });

  it('scores round by round', async () => {
    await sheets.save(game, { scoring: 'lowest', rows: [hand] });
    const id = await plays.start({ bggId: 7 }, 'Hearts');
    const screen = await open(`/play/${id}/scores`);
    await screen.type('Points, round 1, A', '13');
    await screen.tap('Add round');
    await screen.type('Points, round 2, A', '5');
    expect((await stored(id)).players[0].score).toBe(18);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await screen.tap('Remove round 2');
    expect((await stored(id)).players[0].score).toBe(13);
  });

  it('makes a score negative with the ± button', async () => {
    const id = await plays.start({ bggId: 9 }, 'Root');
    const screen = await open(`/play/${id}/scores`);
    const field = screen.field('A’s score')!;
    field.dispatchEvent(new Event('focus'));
    await screen.settle();
    field.value = '5';
    await screen.tap('Change the sign of A’s score');
    field.dispatchEvent(new Event('blur'));
    await screen.settle();
    expect((await stored(id)).players[0].score).toBe(-5);
  });

  it('goes to just totals after asking, and starts optional rows as last time', async () => {
    await sheets.save(game, { scoring: 'highest', rows: [birds, eggs] });
    const first = await plays.start({ bggId: 7 }, 'Wingspan');
    let screen = await open(`/play/${first}/scores`);
    const options = 'How is it won, and optional rowsHighest';
    await screen.tap(options);
    await screen.tap('Eggs');
    expect(screen.field('Eggs, A')).toBeNull();
    await screen.type('Birds, A', '9');
    await plays.finish(first, p => p, null);

    const second = await plays.start({ bggId: 7 }, 'Wingspan');
    await TestBed.inject(Router).navigateByUrl(`/play/${second}/scores`);
    await screen.settle();
    await screen.tap(options);
    expect(screen.button('Eggs')!.getAttribute('aria-pressed')).toBe('false');
    await screen.type('Birds, A', '4');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await screen.tap('Just totals');
    expect(await stored(second)).toMatchObject({ sheet: null, players: [{ score: 4 }] });
    expect(screen.field('A’s score')!.value).toBe('4');
    await screen.tap('Use the scoresheet');
    expect(screen.field('Birds, A')).not.toBeNull();
  });

  it('changes only the play it was opened from, and leaves others and their totals', async () => {
    await sheets.save(game, { scoring: 'highest', rows: [birds] });
    const ids: string[] = [];
    for (const score of [5, 6]) {
      const id = await plays.start({ bggId: 7 }, 'Wingspan');
      ids.push(id);
      await plays.update(id, p => ({ ...p, sheet: { rows: [birds], rounds: 1, off: [], values: { [p.players[0].id]: { birds: [score] } } }, players: p.players.map(x => ({ ...x, score })) }));
    }
    await sheets.save(game, { scoring: 'highest', rows: [{ ...birds, name: 'Fowl' }, eggs] }, ids[1]);
    expect((await stored(ids[0])).sheet!.rows).toEqual([birds]);
    expect((await stored(ids[1])).sheet!.rows.map(r => r.name)).toEqual(['Fowl', 'Eggs']);
    expect((await stored(ids[1])).players[0].score).toBe(6);
    await sheets.remove((await dbs.current().scoresheets.toArray())[0]);
    expect((await stored(ids[0])).sheet!.rows).toEqual([birds]);
  });

  it('copies a friend’s sheet as the user’s own, offering each once', async () => {
    const id = await plays.start({ bggId: 7 }, 'Wingspan');
    const rows = [birds, eggs];
    const shared = { ...(await stored(id)), id: 'shared', status: 'finished', userId: 'S', loggedBy: 'Sam', photos: [], sheet: { rows, rounds: 1, off: [], values: {} } };
    await dbs.current().shared_plays.add(shared as SharedPlay);
    const screen = await open(`/play/${id}/scores`);
    answer([{ friendName: 'Sam', scoring: 'lowest', rows }, { friendName: 'Priya', scoring: 'lowest', rows: [{ ...birds, id: 'b2' }, { ...eggs, id: 'e2' }] }]);
    await screen.settle();
    expect(screen.el().textContent).toContain('Sam has a scoresheet for this game');
    expect(screen.el().textContent).not.toContain('Priya has');
    await screen.tap('Use this one');
    expect(await dbs.current().scoresheets.toArray()).toEqual([expect.objectContaining({ bggId: 7, scoring: 'lowest', rows })]);
    expect((await stored(id)).scoring).toBe('lowest');
    expect(screen.field('Birds, A')).not.toBeNull();
  });

  it('offers sheets from shared plays without a connection', async () => {
    const id = await plays.start({ bggId: 7 }, 'Wingspan');
    await dbs.current().shared_plays.add({ ...(await stored(id)), id: 's', status: 'finished', userId: 'S', loggedBy: 'Sam', photos: [], sheet: { rows: [birds], rounds: 1, off: [], values: {} } } as SharedPlay);
    const screen = await open(`/play/${id}/scores`);
    http.match(r => r.url.startsWith('/api/friends/scoresheets/')).forEach(r => r.error(new ProgressEvent('error')));
    await screen.settle();
    expect(screen.button('Use this one')).toBeDefined();
  });

  it('shows a friend’s play with its scoresheet, read-only', async () => {
    const id = await plays.start({ bggId: 7 }, 'Wingspan');
    const play = await stored(id);
    await dbs.current().shared_plays.add({
      ...play, id: 's', status: 'finished', userId: 'S', loggedBy: 'Sam', photos: [],
      players: [{ ...play.players[0], score: 12 }], sheet: { rows: [birds, eggs], rounds: 1, off: ['eggs'], values: { [play.players[0].id]: { birds: [12] } } },
    } as SharedPlay);
    const screen = await open('/plays/s');
    expect(screen.el().querySelector('table')).toBeNull();
    await screen.tap('See scoresheet');
    const table = screen.el().querySelector('table')!;
    expect(table.textContent).toContain('Birds');
    expect(table.textContent).not.toContain('Eggs');
    expect(table.querySelector('input')).toBeNull();
  });

  it('doesn’t suggest a sheet for an expansion', async () => {
    await dbs.current().games.add(makeGame(7, 'Oceania', { kind: 'expansion', baseGames: [{ bggId: 1, name: 'Wingspan' }] }));
    const id = await plays.start({ bggId: 7 }, 'Oceania');
    const screen = await open(`/play/${id}/scores`);
    expect(screen.button('Make a scoresheet')).toBeUndefined();
  });

  it('leaves the sheet out of a push while the device doesn’t know it', async () => {
    const id = await plays.start({ bggId: 7 }, 'Wingspan');
    const { sheet: _, ...old } = await stored(id);
    await dbs.current().plays.put(old as Play);
    await dbs.current().outbox.clear();
    await plays.update(id, p => ({ ...p, notes: 'x' }));
    expect((await dbs.current().outbox.toArray())[0].record).not.toHaveProperty('sheet');
    await plays.saveQuick(id);
    expect((await dbs.current().outbox.toArray())[1].record['sheet']).toBeNull();
  });

  describe('of a placeholder', () => {
    it('moves to the game it is matched to, unless that game has one', async () => {
      const placeholders = TestBed.inject(Placeholders);
      const [one, two] = [await placeholders.create('Mine'), await placeholders.create('Also mine')];
      await sheets.save({ bggId: null, placeholderId: one }, { scoring: 'highest', rows: [birds] });
      await sheets.save({ bggId: null, placeholderId: two }, { scoring: 'highest', rows: [eggs] });
      await placeholders.match(one, 7);
      await placeholders.match(two, 7);
      expect(await dbs.current().scoresheets.toArray()).toEqual([
        expect.objectContaining({ id: await sheets.idFor(game), bggId: 7, placeholderId: null, rows: [birds] }),
      ]);
    });

    it('is deleted with it', async () => {
      const placeholders = TestBed.inject(Placeholders);
      const id = await placeholders.create('Mine');
      await sheets.save({ bggId: null, placeholderId: id }, { scoring: 'highest', rows: [birds] });
      await placeholders.remove(id);
      expect(await dbs.current().scoresheets.count()).toBe(0);
    });
  });
});
