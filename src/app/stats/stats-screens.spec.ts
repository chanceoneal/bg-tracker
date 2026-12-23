import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { loginAs } from '../collection/testing';
import { FriendPageComponent } from '../friends/friend-page/friend-page';
import { PlayPageComponent } from '../plays/play-page/play-page';
import { Play, PlayPlayer, SharedPlay } from '../plays/play.types';
import { DbService } from '../sync/db.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { GameStatsPageComponent } from './game-stats-page/game-stats-page';
import { HistoryPageComponent } from './history-page/history-page';
import { StatsPageComponent } from './stats-page/stats-page';

const player = (id: string, over: Partial<PlayPlayer> = {}): PlayPlayer => ({
  id, userId: null, guestId: null, isMe: false, name: id, score: null, team: null, won: false, ...over,
});
const play = (id: string, over: Partial<Play> = {}, mine: Partial<PlayPlayer> = {}, theirs: Partial<PlayPlayer> = {}): Play => ({
  id, status: 'finished', bggId: 1, placeholderId: null, gameName: 'Wingspan', playedOn: '2026-12-01',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null,
  players: [player('A', { isMe: true, ...mine }), player('Sam', { userId: 'S', ...theirs })], notes: null,
  createdAt: `${over.playedOn ?? '2026-12-01'}T20:00:00.000Z`, updatedAt: '', ...over,
});

describe('stats screens', () => {
  let dbs: DbService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          // Logging in goes there.
          { path: 'play', children: [] },
          { path: 'stats', component: StatsPageComponent },
          { path: 'stats/history', component: HistoryPageComponent },
          { path: 'stats/games/p/:id', component: GameStatsPageComponent },
          { path: 'stats/games/:bggId', component: GameStatsPageComponent },
          { path: 'plays/:id', component: PlayPageComponent },
          { path: 'friends/:id', component: FriendPageComponent },
        ]),
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
      ],
    });
    loginAs('A');
    dbs = TestBed.inject(DbService);
  });

  afterEach(async () => {
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  async function open(url: string) {
    const harness = await RouterTestingHarness.create(url);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 5; i++) {
        await harness.fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    const choose = async (label: string, value: string) => {
      const select = el.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle();
    };
    const type = (value: string) => {
      const box = el.querySelector<HTMLInputElement>('input[type="search"]')!;
      box.value = value;
      box.dispatchEvent(new Event('input'));
    };
    const tap = async (label: string) => {
      const button = [...el.querySelectorAll('button')].find(b => b.textContent!.trim() === label);
      if (!button) throw new Error(`No button "${label}" in: ${text()}`);
      button.click();
      await settle();
    };
    /** The plays in the phone's list; the table has them again. */
    const listed = () => [...el.querySelectorAll('li a[href^="/plays/"]')].map(a => a.getAttribute('href')!.split('/').at(-1));
    return { harness, el, settle, text, choose, type, tap, listed };
  }
  const url = () => decodeURIComponent(TestBed.inject(Router).url);
  const friend = () => dbs.current().friend_links.put({ id: 'l', friendId: 'S', friendName: 'Samuel', status: 'friends', updatedAt: '' });

  it('says so when there are no plays', async () => {
    expect((await open('/stats')).text()).toContain('No plays yet');
  });

  it('shows figures with what they are based on, and links to games and friends', async () => {
    await friend();
    await dbs.current().plays.bulkPut([
      play('1', {}, { won: true }),
      play('2', {}, { won: true }),
      play('3', {}, {}, { won: true }),
      play('4'),
      play('5', { bggId: 2, gameName: 'Pandemic', scoring: 'coop', coopResult: 'won' }),
    ]);
    const { text, el } = await open('/stats');
    expect(text()).toMatch(/Plays\s*5\s*of 2 games/);
    expect(text()).toContain('67%');
    expect(text()).toContain('Won 2 of 3 with a result');
    expect(text()).toContain('1 of 1');
    expect(el.querySelector('a[href="/stats/games/1"]')!.getAttribute('aria-label')).toBe('Wingspan, 4 plays');
    expect(el.querySelector('a[href="/friends/S"]')!.textContent).toContain('You won 2, they won 1');
  });

  it('opens the plays a figure counted, without History’s own filters', async () => {
    await dbs.current().plays.put(play('1'));
    const { el } = await open('/stats?people=uS&winner=me&q=x');
    expect(el.querySelector('app-time-bars a')!.getAttribute('href')).toBe('/stats/history?range=custom&from=2026-12-01&to=2026-12-31&people=uS');
    expect(el.querySelector('app-bar-list a')!.getAttribute('href')).toBe('/stats/games/1?people=uS');
  });

  it('counts a play logged twice once', async () => {
    await dbs.current().plays.put(play('1'));
    await dbs.current().shared_plays.put({
      ...play('2'), players: [player('Sam', { userId: 'S' }), player('A', { isMe: true })], userId: 'S', loggedBy: 'Sam', photos: [],
    });
    expect((await open('/stats')).text()).toMatch(/Plays\s*1\s*of 1 game/);
  });

  it('marks both copies of a play logged twice in History', async () => {
    await dbs.current().plays.put(play('1'));
    await dbs.current().shared_plays.put({
      ...play('2'), players: [player('Sam', { userId: 'S' }), player('A', { isMe: true })], userId: 'S', loggedBy: 'Sam', photos: [],
    });
    const { el } = await open('/stats/history');
    expect(el.querySelectorAll('li a[href="/plays/compare/1/2"]')).toHaveLength(2);
  });

  it('filters History, keeps it in the address, and clears it', async () => {
    await dbs.current().plays.bulkPut([
      play('1', { playedOn: '2026-11-05', notes: 'Rainy evening' }, { won: true }),
      play('2', { playedOn: '2026-12-05', bggId: 2, gameName: 'Root' }, {}, { won: true }),
      play('3', { playedOn: '2025-01-05' }),
    ]);
    const screen = await open('/stats/history');
    expect(screen.listed()).toEqual(['2', '1', '3']);
    await screen.choose('Winner', 'uS');
    expect(screen.listed()).toEqual(['2']);
    expect(url()).toBe('/stats/history?winner=uS');
    await screen.choose('Winner', 'none');
    expect(screen.listed()).toEqual(['3']);
    await screen.tap('Clear filters');
    await screen.choose('Game', 'g1');
    expect(screen.listed()).toEqual(['1', '3']);
    await screen.choose('Add a person', 'uS');
    expect(url()).toBe('/stats/history?people=uS&game=g1');
    await screen.tap('Clear filters');
    // Two letters in one go: the address may not undo the second.
    screen.type('r');
    screen.type('rainy');
    await screen.settle();
    expect(screen.listed()).toEqual(['1']);
    expect(url()).toBe('/stats/history?q=rainy');
    screen.type('nothing like it');
    await screen.settle();
    expect(screen.text()).toContain('No plays match');
    await screen.tap('Clear search and filters');
    expect(screen.listed()).toHaveLength(3);
    expect(screen.el.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('');
  });

  it('opens History as the address says, with more plays asked for', async () => {
    await dbs.current().plays.bulkPut(Array.from({ length: 120 }, (_, i) => play(`p${i}`)));
    const screen = await open('/stats/history?range=custom&from=2026-12-01&to=2026-12-01');
    expect(screen.listed()).toHaveLength(50);
    await screen.tap('Show more');
    expect(screen.listed()).toHaveLength(100);
    expect(url()).toContain('show=100');
    await screen.harness.navigateByUrl('/plays/p3');
    await screen.harness.navigateByUrl('/stats/history?show=100');
    await screen.settle();
    expect(screen.listed()).toHaveLength(100);
  });

  it('shows one game’s scores with the lowest as best where the lowest wins', async () => {
    await dbs.current().plays.bulkPut([
      play('1', { scoring: 'lowest', playedOn: '2026-12-01' }, { score: 12 }, { score: 4 }),
      play('2', { scoring: 'lowest', playedOn: '2026-12-02' }, { score: 5 }, { score: 9 }),
      play('3', { scoring: 'highest', playedOn: '2026-11-02' }, { score: 90 }, { score: 9 }),
    ]);
    const { el, text } = await open('/stats/games/1');
    const rows = [...el.querySelectorAll('table')][0].querySelectorAll('tbody tr');
    expect([...rows].map(r => [...r.children].map(c => c.textContent))).toEqual([
      ['You', '8.5', '12', '5', '5'],
      ['Everyone', '7.5', '12', '4', '4'],
    ]);
    expect(text()).toContain('1 scored another way is left out');
    expect([...el.querySelectorAll('app-score-chart a')].map(a => a.getAttribute('href'))).toEqual(['/plays/1', '/plays/2']);
  });

  it('says a game was never played', async () => {
    expect((await open('/stats/games/9')).text()).toContain('You haven’t played this game yet');
  });

  it('shows head-to-head on a friend’s page, narrowed by dates', async () => {
    await friend();
    await dbs.current().plays.bulkPut([
      play('1', {}, { won: true, score: 9 }, { score: 3 }),
      play('2', { playedOn: '2020-01-01' }, {}, { won: true }),
      play('3', { scoring: 'coop', coopResult: 'lost' }),
    ]);
    const screen = await open('/friends/S');
    expect(screen.text()).toContain('You won 1, Samuel won 1');
    expect(screen.text()).toContain('You 1, Samuel 0');
    expect(screen.text()).toContain('Won 0 of 1');
    await screen.harness.navigateByUrl('/friends/S?range=custom&from=2026-01-01');
    await screen.settle();
    expect(screen.text()).toContain('You won 1, Samuel won 0');
    // The plays themselves stay whole.
    expect(screen.text()).toContain('Plays together · 3');
  });
});
