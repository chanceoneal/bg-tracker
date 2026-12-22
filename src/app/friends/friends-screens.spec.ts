import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { loginAs } from '../collection/testing';
import { ComparePageComponent } from '../plays/compare-page/compare-page';
import { PlayersEditorComponent } from '../plays/editors/players-editor';
import { GuestsPageComponent } from '../plays/guests-page/guests-page';
import { GuestsService } from '../plays/guests.service';
import { PlayMarksService } from '../plays/play-marks.service';
import { PlayPageComponent } from '../plays/play-page/play-page';
import { PlayTabComponent } from '../plays/play-tab/play-tab';
import { Play, SharedPlay } from '../plays/play.types';
import { PlaysService } from '../plays/plays.service';
import { AuthService } from '../services/auth.service';
import { DbService } from '../sync/db.service';
import { SyncEngine } from '../sync/sync-engine';
import { FriendPageComponent } from './friend-page/friend-page';
import { FriendsPageComponent } from './friends-page/friends-page';
import { InvitePageComponent } from './invite-page/invite-page';

@Component({ template: 'blank' })
class Blank {}

describe('friends screens', () => {
  let dbs: DbService;
  let http: HttpTestingController;
  const runNow = vi.fn();

  function setUp(login = true) {
    localStorage.clear();
    sessionStorage.clear();
    runNow.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'friends', component: FriendsPageComponent },
          { path: 'friends/:id', component: FriendPageComponent },
          { path: 'invite/:token', component: InvitePageComponent },
          { path: 'guests', component: GuestsPageComponent },
          { path: 'play', component: PlayTabComponent },
          { path: 'plays/compare/:a/:b', component: ComparePageComponent },
          { path: 'plays/:id', component: PlayPageComponent },
          { path: '**', component: Blank },
        ]),
        { provide: SyncEngine, useValue: { runNow } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    dbs = TestBed.inject(DbService);
    if (login) loginAs('A');
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  async function open(url: string) {
    const harness = await RouterTestingHarness.create(url);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 6; i++) {
        await harness.fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
        harness.detectChanges();
      }
    };
    await settle();
    const button = (name: string) =>
      [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent!.trim()).startsWith(name))!;
    return { el, settle, button };
  }

  const link = (friendId: string, friendName: string, status: 'friends' | 'incoming' | 'outgoing' = 'friends') =>
    dbs.current().friend_links.put({ id: `link-${friendId}`, friendId, friendName, status, updatedAt: '' });
  const player = (over: object = {}) => ({
    id: crypto.randomUUID(), userId: null, guestId: null, isMe: false, name: 'X', score: null, team: null, won: false, ...over,
  });
  const play = (over: Partial<Play> = {}): Play => ({
    id: 'mine', status: 'finished', bggId: 1, placeholderId: null, gameName: 'Wingspan', playedOn: '2026-12-21', setupStartedAt: null,
    gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null,
    players: [player({ isMe: true, name: 'A', score: 9 }), player({ userId: 'B', name: 'Bo' })], notes: null, createdAt: '2026-12-21T20:00:00.000Z', updatedAt: '', ...over,
  });
  const shared = (over: Partial<SharedPlay> = {}): SharedPlay => ({
    ...play({ id: 'theirs', players: [player({ userId: 'B', name: 'Bo', won: true, score: 12 }), player({ isMe: true, name: 'A' })] }),
    userId: 'B', loggedBy: 'Bo', photos: [], ...over,
  });

  it('answers a request, asks someone, and shows the server’s reason', async () => {
    setUp();
    await link('B', 'Bo', 'incoming');
    const { el, settle, button } = await open('/friends');
    button('Accept Bo').click();
    await settle();
    http.expectOne('/api/friends/requests/link-B/accept').flush(null);
    await settle();
    expect(runNow).toHaveBeenCalled();

    const field = el.querySelector<HTMLInputElement>('input[placeholder="Their exact username"]')!;
    field.value = ' cy ';
    field.dispatchEvent(new Event('input'));
    await settle();
    button('Ask').click();
    const req = http.expectOne('/api/friends/requests');
    expect(req.request.body).toEqual({ username: 'cy' });
    req.flush({ error: 'No one has that username' }, { status: 404, statusText: 'x' });
    await settle();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('No one has that username');
  });

  it('shows an invite link', async () => {
    setUp();
    const { el, settle, button } = await open('/friends');
    button('Invite with a link').click();
    http.expectOne('/api/invites').flush({ token: 'abc', expiresAt: '2026-12-29T10:00:00.000Z' });
    await settle();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Invite link"]')!.value).toBe(`${location.origin}/invite/abc`);
  });

  it('opening an invite changes nothing until the button is pressed', async () => {
    setUp();
    const { el, settle, button } = await open('/invite/abc');
    http.expectOne('/api/invites/abc').flush({ username: 'Bo' });
    await settle();
    expect(el.textContent).toContain('Be friends with Bo?');
    http.expectNone('/api/invites/abc/accept');
    button('Be friends').click();
    http.expectOne('/api/invites/abc/accept').flush(null);
    await settle();
    expect(TestBed.inject(Router).url).toBe('/friends');
  });

  it('returns to the invite after registering', async () => {
    setUp(false);
    const { el, settle } = await open('/invite/abc');
    http.expectOne('/api/invites/abc').flush({ username: 'Bo' });
    await settle();
    el.querySelector<HTMLAnchorElement>('a[href="/register"]')!.click();
    await settle();
    TestBed.inject(AuthService).register({ email: 'A@b.co', username: 'A', password: 'hunter22' });
    http.expectOne('/api/auth/register').flush({ token: 't', user: { id: 'A', email: 'A@b.co', username: 'A' } });
    await settle();
    expect(TestBed.inject(Router).url).toBe('/invite/abc');
    expect(sessionStorage.getItem('returnTo')).toBeNull();
  });

  it('shows a friend’s lists and the plays together', async () => {
    setUp();
    await link('B', 'Bo');
    const db = dbs.current();
    await db.friend_entries.bulkPut([
      { id: '1', friendId: 'B', bggId: 13, name: 'Catan', kind: 'base', list: 'owned', updatedAt: '' },
      { id: '2', friendId: 'C', bggId: 14, name: 'Not theirs', kind: 'base', list: 'owned', updatedAt: '' },
    ]);
    await db.plays.put(play());
    await db.shared_plays.put(shared({ gameName: 'Azul' }));
    const { el } = await open('/friends/B');
    expect(el.textContent).toContain('Catan');
    expect(el.textContent).not.toContain('Not theirs');
    expect(el.textContent).toContain('Plays together · 2');
    expect(el.textContent).toContain('Bo won');
  });

  it('shows a shared play read-only, and hides and restores it', async () => {
    setUp();
    await dbs.current().shared_plays.put(shared());
    const { el, settle, button } = await open('/plays/theirs');
    expect(el.textContent).toContain('Logged by Bo');
    expect(el.querySelector('textarea')).toBeNull();
    button('Remove from my history').click();
    await settle();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/play'));
    await settle();
    expect(el.textContent).not.toContain('Wingspan');
    expect((await dbs.current().outbox.toArray())[0]).toMatchObject({ table: 'play_marks', record: { kind: 'hidden', playId: 'theirs', otherPlayId: null } });
    await TestBed.inject(PlayMarksService).show('theirs');
    await settle();
    expect(el.textContent).toContain('Wingspan');
  });

  it('links a guest to a friend after asking, and undoes it', async () => {
    setUp();
    await link('B', 'Bo');
    const guest = await TestBed.inject(GuestsService).add('Bobby');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { el, settle, button } = await open('/guests');
    const select = el.querySelector('select')!;
    select.value = 'B';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('Is Bobby Bo?'));
    expect((await dbs.current().guests.get(guest.id))!.linkedUserId).toBe('B');
    expect(el.textContent).toContain('This is Bo');
    button('Undo the link').click();
    await settle();
    expect((await dbs.current().guests.get(guest.id))!.linkedUserId).toBeNull();
  });

  it('starts a play with friends in place of guests linked to them', async () => {
    setUp();
    await link('B', 'Bo');
    const [guests, plays] = [TestBed.inject(GuestsService), TestBed.inject(PlaysService)];
    const guest = await guests.add('Bobby');
    await dbs.current().plays.put(play({ players: [player({ isMe: true }), player({ guestId: guest.id, name: 'Bobby' })] }));
    await guests.link(guest.id, 'B');
    const id = await plays.start({ bggId: 1 }, 'Wingspan');
    expect((await dbs.current().plays.get(id))!.players[1]).toMatchObject({ userId: 'B', guestId: null, name: 'Bo' });
  });

  it('adds a friend as a player, and a typed friend’s name isn’t made a guest', async () => {
    setUp();
    await link('B', 'Bo');
    await link('C', 'Cy');
    await dbs.current().plays.put(play({ players: [player({ isMe: true, name: 'A' })] }));
    const first = (await dbs.current().plays.get('mine'))!;
    const fixture = TestBed.createComponent(PlayersEditorComponent);
    fixture.componentRef.setInput('play', first);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 6; i++) {
        fixture.componentRef.setInput('play', (await dbs.current().plays.get('mine'))!);
        await fixture.whenStable();
        await new Promise(r => setTimeout(r, 5));
      }
    };
    const press = async (text: string) => {
      [...el.querySelectorAll('button')].find(b => b.textContent!.trim().startsWith(text))!.click();
      await settle();
    };
    await settle();
    await press('Add a player');
    await press('Bo');
    const field = el.querySelector<HTMLInputElement>('input[aria-label="New player\'s name"]')!;
    field.value = 'cy';
    field.dispatchEvent(new Event('input'));
    await settle();
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await settle();
    expect((await dbs.current().plays.get('mine'))!.players.map(p => p.userId ?? null)).toEqual([null, 'B', 'C']);
    expect(await dbs.current().guests.count()).toBe(0);
  });

  describe('a play logged twice', () => {
    async function compare() {
      setUp();
      const db = dbs.current();
      await db.plays.put(play());
      await db.shared_plays.put(shared({ players: [player({ userId: 'B', name: 'Bo' }), player({ isMe: true, name: 'A' })] }));
      await db.play_photos.put({ id: 'ph', playId: 'mine', width: 1, height: 1, bytes: 1, takenAt: '', updatedAt: '' });
      const tab = await open('/play');
      expect(tab.el.textContent).toContain('You and Bo both logged Wingspan');
      tab.el.querySelector<HTMLAnchorElement>('a[href="/plays/compare/mine/theirs"]')!.click();
      await tab.settle();
      return { ...tab, db };
    }

    it('says what is lost, and deletes the user’s copy through the server', async () => {
      const { el, settle, button, db } = await compare();
      expect(el.textContent).toContain('Only your copy has scores and 1 photo');
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      button('Keep Bo’s').click();
      await settle();
      expect(await db.plays.count()).toBe(1);
      http.expectOne('/api/plays/mine/replace-with/theirs').flush(null);
      await settle();
      expect([await db.plays.count(), await db.play_photos.count(), await db.outbox.count()]).toEqual([0, 0, 0]);
      expect(TestBed.inject(Router).url).toBe('/play');
    });

    it('keeps the user’s copy when the server refuses, or when it hasn’t synced', async () => {
      const { el, settle, button, db } = await compare();
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      button('Keep Bo’s').click();
      await settle();
      http.expectOne('/api/plays/mine/replace-with/theirs').flush({ error: 'The other copy is gone, so yours was kept' }, { status: 409, statusText: 'x' });
      await settle();
      expect(el.querySelector('[role=alert]')!.textContent).toContain('yours was kept');
      expect(await db.plays.count()).toBe(1);

      await TestBed.inject(PlaysService).update('mine', p => ({ ...p, notes: 'new' }));
      await settle();
      button('Keep Bo’s').click();
      await settle();
      http.expectNone('/api/plays/mine/replace-with/theirs');
      expect(el.querySelector('[role=alert]')!.textContent).toContain('hasn’t synced');
    });

    it('hides the other copy, or stops asking', async () => {
      const { el, settle, button, db } = await compare();
      button('They’re different plays').click();
      await settle();
      expect(await db.play_marks.toArray()).toMatchObject([{ kind: 'not_duplicate', playId: 'mine', otherPlayId: 'theirs' }]);
      expect(el.textContent).not.toContain('both logged');
      await db.play_marks.clear();
      await TestBed.inject(Router).navigateByUrl('/plays/compare/mine/theirs');
      await settle();
      button('Keep mine').click();
      await settle();
      expect(await db.play_marks.toArray()).toMatchObject([{ kind: 'hidden', playId: 'theirs' }]);
      expect(await db.plays.count()).toBe(1);
    });
  });
});
