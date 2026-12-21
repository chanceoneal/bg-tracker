import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, TitleStrategy, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { loginAs } from '../collection/testing';
import { PageTitle } from '../shell/page-title';
import { PlayBarComponent } from '../shell/play-bar';
import { DbService } from '../sync/db.service';
import { NetworkService } from '../sync/network.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { ChooseGameComponent } from './choose-game/choose-game';
import { Play } from './play.types';
import { PlayFlowComponent } from './play-flow/play-flow';
import { PlayPageComponent } from './play-page/play-page';
import { PlayTabComponent } from './play-tab/play-tab';
import { PlaysService } from './plays.service';

@Component({ template: '' })
class Blank {}

/** A screen with the play bar under it, as the shell shows it. */
@Component({ imports: [PlayBarComponent], template: '<app-play-bar />' })
class WithBar {}

describe('play screens', () => {
  let dbs: DbService;
  let plays: PlaysService;
  let online: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    localStorage.clear();
    online = signal(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'games', component: Blank },
          { path: 'play', component: PlayTabComponent, title: 'Play' },
          { path: 'play/new', component: ChooseGameComponent, title: 'Log a play' },
          { path: 'play/:id', component: PlayFlowComponent, title: 'Play' },
          { path: 'plays/:id', component: PlayPageComponent, title: 'Play' },
          { path: 'elsewhere', component: WithBar },
        ]),
        { provide: TitleStrategy, useExisting: PageTitle },
        { provide: NetworkService, useValue: { online } },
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

  async function open(url: string) {
    const harness = await RouterTestingHarness.create(url);
    const el = () => harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        await harness.fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const button = (text: string) =>
      [...el().querySelectorAll('button')].find(b => b.textContent!.replace(/\s+/g, ' ').trim() === text) as HTMLButtonElement | undefined;
    const tap = async (text: string) => {
      const target = button(text);
      if (!target) throw new Error(`No button "${text}" in: ${el().textContent}`);
      target.click();
      await settle();
    };
    const navigate = async (to: string) => {
      await harness.navigateByUrl(to);
      await settle();
    };
    return { harness, el, settle, button, tap, navigate };
  }

  const stored = (id: string) => dbs.current().plays.get(id) as Promise<Play>;
  const playIdFromUrl = () => TestBed.inject(Router).url.split('/').at(-1)!;

  async function finishedPlay(bggId: number, name: string): Promise<string> {
    const id = await plays.start({ bggId }, name);
    await plays.finish(id, p => p, null);
    return id;
  }

  it('logs a play of a recent game in two taps: the game, then Save play', async () => {
    await finishedPlay(7, 'Heat');
    const { tap, el } = await open('/play');
    await tap('Heat');
    expect(TestBed.inject(Router).url).toMatch(/^\/play\/[0-9a-f-]{36}$/);
    const id = playIdFromUrl();
    await tap('Save play');
    expect(el().textContent).toContain('Play saved');
    expect(await stored(id)).toMatchObject({ status: 'finished', scoring: 'none', setupStartedAt: null });
  });

  it('runs setup and game timers, pauses and stays paused after reopening', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    const screen = await open(`/play/${id}`);
    await screen.tap('Start setup');
    expect((await stored(id)).setupStartedAt).not.toBeNull();
    expect(screen.button('Start game')).toBeDefined();
    await screen.tap('Pause');
    expect(screen.el().textContent).toContain('Paused');
    expect(screen.el().querySelector('[role="timer"]')!.getAttribute('aria-label')).toMatch(/^Setup time, 0 minutes, paused$/);

    await screen.navigate('/play');
    await screen.navigate(`/play/${id}`);
    expect(screen.button('Resume')).toBeDefined();
    await screen.tap('Resume');
    await screen.tap('Start game');
    expect(screen.el().textContent).toContain('Setup took');
    await screen.tap('Finish');
    expect((await stored(id)).endedAt).not.toBeNull();
    expect(screen.el().textContent).toContain('How is it won?');
  });

  it('enters scores, preselects the best score as winner and saves once', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    await plays.update(id, p => ({
      ...p,
      players: [...p.players, { id: 'sam', guestId: null, isMe: false, name: 'Sam', score: null, team: null, won: false }],
    }));
    const screen = await open(`/play/${id}`);
    await screen.tap('Skip timing, enter scores');
    const fields = () => [...screen.el().querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')];
    const setScore = async (label: string, value: string) => {
      const field = fields().find(f => f.getAttribute('aria-label') === label)!;
      field.value = value;
      field.dispatchEvent(new Event('change'));
      await screen.settle();
    };
    await setScore('A’s score', '81');
    await setScore('Sam’s score', '87');
    expect(fields()[0].getAttribute('aria-label')).toBe('Sam’s score');
    await screen.tap('Next');
    expect(screen.el().textContent).toContain('suggested from scores');
    expect(screen.button('Sam')!.getAttribute('aria-pressed')).toBe('true');

    const finish = vi.spyOn(plays, 'finish');
    screen.button('Save play')!.click();
    screen.button('Save play')?.click();
    await screen.settle();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(screen.el().textContent).toContain('Sam won');
    const saved = await stored(id);
    expect(saved.status).toBe('finished');
    expect(saved.players.map(p => p.won)).toEqual([false, true]);
  });

  it('saves the rating chosen on the finish screen with the play', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    const screen = await open(`/play/${id}`);
    await screen.tap('Skip timing, enter scores');
    await screen.tap('Next');
    screen.el().querySelector<HTMLButtonElement>('[aria-label="8 out of 10"]')!.click();
    await screen.settle();
    await screen.tap('Save play');
    expect((await dbs.current().ratings.toArray())[0]).toMatchObject({ bggId: 7, rating: 8 });
  });

  it('asks before discarding a play', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    const screen = await open(`/play/${id}`);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await screen.tap('Discard');
    expect(await stored(id)).toBeDefined();
    confirm.mockReturnValue(true);
    await screen.tap('Discard');
    expect(await dbs.current().plays.get(id)).toBeUndefined();
    expect(TestBed.inject(Router).url).toBe('/play');
  });

  it('shows the running play on other screens, with Pause, but not on its own', async () => {
    const id = await plays.start({ bggId: 7 }, 'Heat');
    await plays.update(id, p => ({ ...p, gameStartedAt: new Date().toISOString() }));
    const screen = await open('/elsewhere');
    expect(screen.el().textContent).toContain('Heat');
    expect(screen.el().textContent).toContain('Game 0:0');
    screen.el().querySelector<HTMLButtonElement>('[aria-label="Pause Heat"]')!.click();
    await screen.settle();
    expect(screen.el().textContent).toContain('Paused');
    expect((await stored(id)).pauses).toHaveLength(1);
    await screen.navigate(`/play/${id}`);
    expect(screen.el().querySelector('[aria-label="Resume Heat"]')).toBeNull();
  });

  it('lists plays in progress and recent plays on the Play tab', async () => {
    await finishedPlay(7, 'Heat');
    const running = await plays.start({ bggId: 9 }, 'Root');
    const { el } = await open('/play');
    expect(el().textContent).toContain('In progress');
    expect(el().querySelector(`a[href="/play/${running}"]`)!.textContent).toContain('Choosing players');
    expect(el().textContent).toContain('Recent plays');
    expect(el().querySelector('a[href^="/plays/"]')!.textContent).toContain('Heat');
  });

  it('offers a placeholder offline and starts a play of it', async () => {
    online.set(false);
    const screen = await open('/play/new');
    const box = screen.el().querySelector<HTMLInputElement>('input[type="search"]')!;
    box.value = 'Homebrew';
    box.dispatchEvent(new Event('input'));
    await screen.settle();
    await screen.tap('Add "Homebrew" as a placeholder game');
    const play = await stored(playIdFromUrl());
    expect(play).toMatchObject({ bggId: null, gameName: 'Homebrew' });
    expect(play.placeholderId).not.toBeNull();
  });

  it('edits a saved play and deletes it after asking', async () => {
    const id = await finishedPlay(7, 'Heat');
    const screen = await open(`/plays/${id}`);
    const notes = screen.el().querySelector<HTMLTextAreaElement>('#play-notes')!;
    notes.value = 'Close game';
    notes.dispatchEvent(new Event('change'));
    await screen.settle();
    expect((await stored(id)).notes).toBe('Close game');

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await screen.tap('Delete play');
    expect(await dbs.current().plays.get(id)).toBeUndefined();
    expect(TestBed.inject(Router).url).toBe('/play');
  });

  it('opens a finished play on its own page', async () => {
    const id = await finishedPlay(7, 'Heat');
    await open(`/play/${id}`);
    expect(TestBed.inject(Router).url).toBe(`/plays/${id}`);
  });
});
