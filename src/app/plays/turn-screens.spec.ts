import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { loginAs } from '../collection/testing';
import { DbService } from '../sync/db.service';
import { NetworkService } from '../sync/network.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { Play } from './play.types';
import { PlayFlowComponent } from './play-flow/play-flow';
import { playFlowMatcher } from './play-flow/play-flow-matcher';
import { PlaysService } from './plays.service';
import { newRow } from './scoresheet';
import { ScoresheetsService } from './scoresheets.service';

@Component({ template: '' })
class Blank {}

describe('turn timers and rounds on the play screen', () => {
  let dbs: DbService;
  let plays: PlaysService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'play', component: Blank }, { matcher: playFlowMatcher, component: PlayFlowComponent }]),
        { provide: NetworkService, useValue: { online: signal(true) } },
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
      ],
    });
    loginAs('A');
    dbs = TestBed.inject(DbService);
    plays = TestBed.inject(PlaysService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  const stored = (id: string) => dbs.current().plays.get(id) as Promise<Play>;
  const url = () => TestBed.inject(Router).url;

  async function open(to: string) {
    // The app does this on its first navigation; Back needs it.
    TestBed.inject(Router).setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create(to);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 6; i++) {
        await harness.fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const button = (text: string) =>
      [...el.querySelectorAll('button')].find(b => b.textContent!.replace(/\s+/g, ' ').trim() === text || b.getAttribute('aria-label') === text);
    const tap = async (text: string) => {
      const target = button(text);
      if (!target) throw new Error(`No button "${text}" in: ${el.textContent}`);
      target.click();
      await settle();
    };
    const type = async (label: string, value: string) => {
      const field = el.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
      field.value = value;
      field.dispatchEvent(new Event('change'));
      await settle();
    };
    return { el, button, tap, type };
  }

  async function withSam(): Promise<string> {
    const id = await plays.start({ bggId: 7 }, 'Brass');
    await plays.update(id, p => ({ ...p, players: [...p.players, { id: 'sam', guestId: null, isMe: false, name: 'Sam', score: null, team: null, won: false }] }));
    return id;
  }

  it('takes turns in the order arranged with the arrows', async () => {
    const id = await withSam();
    const screen = await open(`/play/${id}`);
    await screen.tap('Add turn timers');
    await screen.tap('Move Sam up');
    await screen.tap('Start game, no setup');
    expect(screen.el.textContent).toContain('Sam’s turn');
    await screen.tap('End turn');
    expect(screen.el.textContent).toContain('A’s turn');
    await screen.tap('Switch to the Admin timer');
    expect((await stored(id)).turns!.clock).toBe('admin');
    await screen.tap('Back to A’s turn');
    await screen.tap('End turn');
    expect((await stored(id)).turns!.player).toBe('sam');
  });

  it('sets limits in minutes for everyone or one player, and shows time past them', async () => {
    const id = await withSam();
    await plays.update(id, p => ({ ...p, gameStartedAt: new Date(Date.now() - 100_000).toISOString() }));
    const screen = await open(`/play/${id}`);
    await screen.tap('Add turn timers');
    await screen.tap('Time limits and timer settings');
    await screen.type('Minutes for everyone', '1.5');
    await screen.type('Minutes for Sam', '20');
    const limits = async () => Object.values((await stored(id)).turns!.limits).sort();
    expect(await limits()).toEqual([1200, 90]);
    await screen.type('Minutes for Sam', '-1');
    expect(screen.el.querySelector('[role="alert"]')!.textContent).toContain('Limits are minutes');
    expect(await limits()).toEqual([1200, 90]);
    await screen.tap('Start A’s turn');
    await plays.update(id, p => ({ ...p, turns: { ...p.turns!, spent: { [p.turns!.player!]: 100_000 } } }));
    await vi.waitFor(async () => {
      await screen.type('Minutes for Sam', '20');
      expect(screen.el.querySelector('app-turn-timers [role="timer"]')!.textContent).toMatch(/−0:1\d/);
    });
  });

  it('ends a round on its scoresheet with Admin running, and starts the next one', async () => {
    await TestBed.inject(ScoresheetsService).save({ bggId: 7, placeholderId: null }, { scoring: 'highest', rows: [{ ...newRow('Points'), id: 'r', perRound: true }], rounds: 1 });
    const id = await withSam();
    const screen = await open(`/play/${id}`);
    await screen.tap('Add turn timers');
    await screen.tap('Start game, no setup');
    await screen.tap('End round');
    expect(url()).toBe(`/play/${id}/scores`);
    expect(await stored(id)).toMatchObject({ round: { number: 1, over: true }, turns: { clock: 'admin' } });
    expect(screen.el.textContent).not.toContain('Edit players');
    await screen.type('Points, round 1, A', '5');
    await screen.tap('Start round 2');
    expect(url()).toBe(`/play/${id}`);
    expect(screen.el.textContent).toContain('Round 2');
    expect(screen.el.textContent).toContain('A’s turn');
    await screen.tap('End round');
    await screen.type('Points, round 2, Sam', '9');
    await screen.tap('Finish game');
    expect(url()).toBe(`/play/${id}/finish`);
    expect(screen.button('Sam')!.getAttribute('aria-pressed')).toBe('true');
    await screen.tap('Save play');
    expect(screen.el.textContent).toContain('Play saved');
    expect(await stored(id)).toMatchObject({ status: 'finished', turns: { clock: null }, players: [{ score: 5 }, { score: 9 }] });
  });

  it('has End round only for games with rounds or turn timers', async () => {
    const id = await withSam();
    const screen = await open(`/play/${id}`);
    await screen.tap('Start game, no setup');
    expect(screen.button('End round')).toBeUndefined();
    await screen.tap('Scoresheet');
    expect(url()).toBe(`/play/${id}/scores`);
    await screen.tap('Back to the timer');
    await screen.tap('Finish');
    expect(url()).toBe(`/play/${id}/scores`);
  });
});
