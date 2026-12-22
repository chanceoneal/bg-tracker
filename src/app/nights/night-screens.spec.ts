import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { ListName } from '../collection/collection.types';
import { loginAs, makeGame } from '../collection/testing';
import { FriendPageComponent } from '../friends/friend-page/friend-page';
import { GameRatingsComponent } from '../friends/game-ratings';
import { WantToPlayPageComponent } from '../friends/want-to-play-page/want-to-play-page';
import { PlayFlowComponent } from '../plays/play-flow/play-flow';
import { PlayTabComponent } from '../plays/play-tab/play-tab';
import { PlaysService } from '../plays/plays.service';
import { DbService } from '../sync/db.service';
import { SyncEngine } from '../sync/sync-engine';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { NightPageComponent } from './night-page/night-page';
import { NightStartComponent } from './night-start/night-start';
import { Night } from './night.types';
import { NightsService } from './nights.service';
import { PickerPageComponent } from './picker-page/picker-page';

@Component({ template: 'blank' })
class Blank {}

@Component({ imports: [GameRatingsComponent], template: '<app-game-ratings [bggId]="1" />' })
class Ratings {}

describe('game nights', () => {
  let dbs: DbService;
  let nights: NightsService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'play', component: PlayTabComponent },
          { path: 'play/:id', component: PlayFlowComponent },
          { path: 'night/new', component: NightStartComponent },
          { path: 'night/:id', component: NightPageComponent },
          { path: 'night/:id/pick', component: PickerPageComponent },
          { path: 'friends/want-to-play', component: WantToPlayPageComponent },
          { path: 'friends/:id', component: FriendPageComponent },
          { path: 'ratings', component: Ratings },
          { path: '**', component: Blank },
        ]),
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
        { provide: SyncEngine, useValue: { runNow: async () => {}, refreshNights: async () => {}, forgetOthers: async () => ({}) } },
      ],
    });
    loginAs('A');
    dbs = TestBed.inject(DbService);
    nights = TestBed.inject(NightsService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  async function open(url: string) {
    const harness = await RouterTestingHarness.create(url);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 8; i++) {
        await harness.fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const button = (name: string) =>
      [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent!.replace(/\s+/g, ' ').trim()).startsWith(name))!;
    const press = async (name: string) => {
      button(name).click();
      await settle();
    };
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    return { el, settle, button, press, text };
  }

  const befriend = (id: string, name: string) =>
    dbs.current().friend_links.put({ id: `link-${id}`, friendId: id, friendName: name, status: 'friends', updatedAt: '' });
  const own = (bggId: number, name: string, list: ListName = 'owned') =>
    dbs.current().collection_entries.put({ id: `a${bggId}${list}`, bggId, name, kind: 'base', list, updatedAt: '' });
  const theirs = (friendId: string, bggId: number, name: string, list: ListName = 'owned') =>
    dbs.current().friend_entries.put({ id: `${friendId}${bggId}${list}`, friendId, bggId, name, kind: 'base', list, updatedAt: '' });
  const night = async (id: string) => (await dbs.current().game_nights.get(id))!;
  const peopleOf = async (id: string) => (await dbs.current().night_people.where('nightId').equals(id).toArray()).map(p => p.name).sort();
  /** Someone the server put at the night: nobody can add a stranger from this phone. */
  const stranger = (nightId: string, sharesLists: boolean | null) =>
    dbs.current().night_people.put({ id: 'stranger', nightId, userId: 'C', name: 'Cy', sharesLists, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  const loaded = async (id: string): Promise<Night> => {
    await vi.waitFor(() => {
      TestBed.tick();
      expect(nights.open()?.some(n => n.id === id)).toBe(true);
    });
    return nights.open()!.find(n => n.id === id)!;
  };

  it('starts from the people of the last play, with the user pushed first', async () => {
    await befriend('B', 'Bo');
    const plays = TestBed.inject(PlaysService);
    await plays.start({ bggId: 1 }, 'Azul', { id: 'old', people: [{ userId: 'A', name: 'A' }, { userId: 'B', name: 'Bo' }, { userId: null, name: 'Gus' }] });
    const [play] = await dbs.current().plays.toArray();
    await plays.finish(play.id, p => p, null);

    await vi.waitFor(() => {
      TestBed.tick();
      expect(plays.history()).toHaveLength(1);
    });

    const { press, button } = await open('/night/new');
    expect(button('Remove Bo')).toBeTruthy();
    await press('Remove Gus');
    await press('Bo'); // as the host
    await press('Start game night');
    const [created] = await dbs.current().game_nights.toArray();
    expect(created).toMatchObject({ hostUserId: 'B', startedBy: 'A', endedAt: null });
    expect(TestBed.inject(Router).url).toBe(`/night/${created.id}`);
    expect(await peopleOf(created.id)).toEqual(['A', 'Bo']);
    const pushed = (await dbs.current().outbox.toArray()).filter(e => e.table.startsWith('game_n') || e.table === 'night_people');
    expect(pushed.map(e => [e.table, (e.record as { userId?: string }).userId])).toEqual([['game_nights', undefined], ['night_people', 'A'], ['night_people', 'B']]);
  });

  it('makes one record of the same person or game added twice', async () => {
    const id = await nights.begin('A', []);
    const before = await loaded(id);
    await nights.addPerson(before, { userId: null, name: 'Gus' });
    await nights.addPerson(before, { userId: null, name: 'gus ' });
    await nights.bring(before, [{ bggId: 1, name: 'Azul', kind: 'base' }], 'A');
    await nights.bring(before, [{ bggId: 1, name: 'Azul', kind: 'base' }], null);
    expect(await dbs.current().night_people.count()).toBe(2);
    expect(await dbs.current().night_games.count()).toBe(1);
  });

  it('clears the host when they are removed, and leaves and ends', async () => {
    await befriend('B', 'Bo');
    const id = await nights.begin('B', [{ userId: 'B', name: 'Bo' }]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { press, text } = await open(`/night/${id}`);
    await press('Remove Bo');
    expect(await peopleOf(id)).toEqual(['A']);
    expect((await night(id)).hostUserId).toBeNull();
    await press('End game night');
    expect((await night(id)).endedAt).not.toBeNull();
    expect(text()).toContain('Start game night');
  });

  it('is over 12 hours after the last activity', async () => {
    const id = await nights.begin('A', []);
    await loaded(id);
    const old = new Date(Date.now() - 12 * 3_600_000 - 1000).toISOString();
    await dbs.current().night_people.toCollection().modify({ updatedAt: old });
    await dbs.current().game_nights.update(id, { updatedAt: old, lastActivityAt: old });
    const { text } = await open(`/night/${id}`);
    expect(text()).toContain('This game night is over');
  });

  it('asks before showing lists to someone who isn’t a friend, and only then', async () => {
    await befriend('B', 'Bo');
    const id = await nights.begin('A', [{ userId: 'B', name: 'Bo' }]);
    const { press, settle, text } = await open(`/night/${id}`);
    expect(text()).not.toContain('Show your games');
    await stranger(id, null);
    await settle();
    expect(text()).toContain('Show your games to everyone here?');
    expect(text()).toContain('Cy isn’t your friend');
    expect(text()).toContain('Cy’s games and ratings aren’t counted here');
    const answer = async () => (await dbs.current().night_people.filter(p => p.userId === 'A').first())!.sharesLists;
    expect(await answer()).toBeNull();
    await press('Not now');
    expect(await answer()).toBe(false);
    expect(text()).not.toContain('Show your games to everyone here?');
    await press('Show my games');
    expect(await answer()).toBe(true);
    await press('Stop showing');
    expect(await answer()).toBe(false);
  });

  it('opens the lists of someone there only while they show them, without friends’ actions', async () => {
    const id = await nights.begin('A', []);
    await theirs('C', 5, 'Brass');
    await stranger(id, false);
    const { settle, text, button } = await open('/friends/C');
    expect(text()).not.toContain('Brass');
    await stranger(id, true);
    await settle();
    expect(text()).toContain('Brass');
    expect(text()).toContain('until the game night ends');
    expect(button('Remove friend')).toBeUndefined();
    await nights.end(await loaded(id));
    await settle();
    expect(text()).not.toContain('Brass');
  });

  it('ticks a game someone brought, and shows a hidden host’s shelf as hidden', async () => {
    await own(1, 'Azul');
    const id = await nights.begin('A', []);
    await stranger(id, null);
    await nights.setHost(await loaded(id), 'C');
    const { el, press, settle, text } = await open(`/night/${id}`);
    expect(text()).toContain('Cy’s shelf isn’t shown to you');
    expect(text()).toContain('0 games tonight');
    await press('Add games people brought');
    el.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    await settle();
    expect(text()).toContain('1 game tonight');
    expect(text()).toContain('From your shelf');
    await press('Take Azul off the list');
    expect(await dbs.current().night_games.count()).toBe(0);
  });

  it('filters, picks, plays with everyone there, then picks the next or ends', async () => {
    await befriend('B', 'Bo');
    await own(1, 'Azul');
    await own(2, 'Brass');
    await dbs.current().games.bulkPut([
      makeGame(1, 'Azul', { minPlayers: 2, maxPlayers: 4, bestPlayers: [3], playingTime: 45, weight: 1.8 }),
      makeGame(2, 'Brass', { minPlayers: 2, maxPlayers: 4, playingTime: 120, weight: 3.9 }),
    ]);
    const id = await nights.begin('A', [{ userId: 'B', name: 'Bo' }, { userId: null, name: 'Gus' }]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { el, press, text } = await open(`/night/${id}/pick`);
    expect(text()).toContain('Matching · 2');
    expect(text()).toContain('Best with 3');
    await press('Heavy');
    await press('45m');
    expect(text()).toContain('No games match.');
    await press('Allow any time to see 1 game');
    expect(text()).toContain('Brass');
    await press('Heavy');
    await press('45m');
    expect(text()).toContain('Matching · 1');
    await press('Pick for us');
    expect(el.querySelector('[role=dialog]')!.textContent).toContain('Azul');
    await press('Play this');

    const [play] = await dbs.current().plays.toArray();
    expect(play).toMatchObject({ bggId: 1, nightId: id, status: 'in_progress' });
    expect(play.players.map(p => [p.name, p.isMe, p.userId, p.guestId !== null])).toEqual([['A', true, null, false], ['Bo', false, 'B', false], ['Gus', false, null, true]]);
    expect(TestBed.inject(Router).url).toBe(`/play/${play.id}`);
    expect((await dbs.current().meta.get('nightFilters'))!.value).toMatchObject({ nightId: id, filters: { minutes: 45, weights: [] } });

    expect(await dbs.current().guests.count()).toBe(1);

    await press('Save play');
    expect(text()).toContain('Pick the next game');
    await press('End game night');
    expect((await night(id)).endedAt).not.toBeNull();
    expect(await dbs.current().plays.count()).toBe(1);
  });

  it('asks before starting a second night', async () => {
    await nights.begin('A', []);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { press } = await open('/night/new');
    await press('Start game night');
    expect(ask).toHaveBeenCalled();
    expect(await dbs.current().game_nights.count()).toBe(1);
  });

  it('keeps people who are only at the night off the friends’ screens', async () => {
    await befriend('B', 'Bo');
    const id = await nights.begin('A', []);
    await stranger(id, true);
    await own(1, 'Azul', 'want_to_play');
    await own(2, 'Brass', 'want_to_play');
    await theirs('B', 1, 'Azul', 'want_to_play');
    await theirs('B', 1, 'Azul');
    await theirs('C', 2, 'Brass', 'want_to_play');
    await dbs.current().friend_ratings.bulkPut([
      { id: 'r1', friendId: 'B', bggId: 1, rating: 8, updatedAt: '' },
      { id: 'r2', friendId: 'C', bggId: 1, rating: 3, updatedAt: '' },
    ]);
    const wanted = await open('/friends/want-to-play');
    expect(wanted.text()).toContain('Wanted by You, Bo');
    expect(wanted.text()).toContain('Owned by Bo');
    expect(wanted.text()).not.toContain('Brass');
    await TestBed.inject(Router).navigateByUrl('/ratings');
    await wanted.settle();
    expect(wanted.text()).toContain('Bo 8');
    expect(wanted.text()).not.toContain('Cy');
  });
});
