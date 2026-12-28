import { CanDeactivateFn, CanMatchFn, Routes } from '@angular/router';
import { authGuard } from './services/auth.guard';
import { keyboardClosed } from './shell/keyboard-closed';
import { ShellComponent } from './shell/shell';

/** Addresses without a BoardGameGeek ID fall through to the redirect at the end. */
const hasGameId: CanMatchFn = (_route, segments) => {
  const id = segments[1].path;
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
};

/** A screen with unsaved changes asks before it is left. */
const canLeaveSheet: CanDeactivateFn<{ canLeave(): boolean }> = page => page.canLeave();

// `data.back` puts a back arrow in the frame's header. Its value is where the arrow leads when the
// page was opened directly; otherwise it leads to the previous page.
export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./login/login').then(m => m.LoginComponent), title: 'Log in' },
  { path: 'register', loadComponent: () => import('./register/register').then(m => m.RegisterComponent), title: 'Create account' },
  {
    path: 'forgot-password',
    loadComponent: () => import('./password-reset/forgot-password').then(m => m.ForgotPasswordComponent),
    title: 'Forgot password',
  },
  {
    path: 'reset-password',
    loadComponent: () => import('./password-reset/reset-password').then(m => m.ResetPasswordComponent),
    title: 'Set a new password',
  },
  { path: 'invite/:token', loadComponent: () => import('./friends/invite-page/invite-page').then(m => m.InvitePageComponent), title: 'Invite' },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    canActivateChild: [keyboardClosed],
    children: [
      {
        path: 'games',
        loadComponent: () => import('./games/search/search').then(m => m.SearchComponent),
        title: 'Games',
      },
      {
        path: 'games/p/:id/scoresheet',
        loadComponent: () => import('./plays/scoresheet-page/scoresheet-page').then(m => m.ScoresheetPageComponent),
        canDeactivate: [canLeaveSheet],
        title: 'Scoresheet',
        data: { back: '/games' },
      },
      {
        path: 'games/:bggId/scoresheet',
        canMatch: [hasGameId],
        loadComponent: () => import('./plays/scoresheet-page/scoresheet-page').then(m => m.ScoresheetPageComponent),
        canDeactivate: [canLeaveSheet],
        title: 'Scoresheet',
        data: { back: '/games' },
      },
      {
        path: 'games/p/:id',
        loadComponent: () =>
          import('./games/placeholder-page/placeholder-page').then(m => m.PlaceholderPageComponent),
        title: 'Placeholder',
        data: { back: '/games' },
      },
      {
        path: 'games/:bggId',
        canMatch: [hasGameId],
        loadComponent: () => import('./games/game-page/game-page').then(m => m.GamePageComponent),
        title: 'Game',
        data: { back: '/games' },
      },
      // Any other address under /games, such as one with no game ID, opens the games screen.
      { path: 'games/**', redirectTo: '/games' },
      {
        path: 'collection',
        loadComponent: () => import('./collection/collection-page/collection-page').then(m => m.CollectionPageComponent),
        title: 'Collection',
      },
      {
        path: 'collection/import',
        loadComponent: () => import('./collection/import/import-page').then(m => m.ImportPageComponent),
        title: 'Import',
        data: { back: '/collection' },
      },
      {
        path: 'play',
        loadComponent: () => import('./plays/play-tab/play-tab').then(m => m.PlayTabComponent),
        title: 'Play',
      },
      {
        path: 'play/new',
        loadComponent: () => import('./plays/choose-game/choose-game').then(m => m.ChooseGameComponent),
        title: 'Log a play',
        data: { back: '/play' },
      },
      {
        path: 'play/:id',
        loadComponent: () => import('./plays/play-flow/play-flow').then(m => m.PlayFlowComponent),
        title: 'Play',
        data: { back: '/play' },
      },
      {
        path: 'night/new',
        loadComponent: () => import('./nights/night-start/night-start').then(m => m.NightStartComponent),
        title: 'Start a game night',
        data: { back: '/play' },
      },
      {
        path: 'night/:id',
        loadComponent: () => import('./nights/night-page/night-page').then(m => m.NightPageComponent),
        title: 'Game night',
        data: { back: '/play' },
      },
      {
        path: 'night/:id/pick',
        loadComponent: () => import('./nights/picker-page/picker-page').then(m => m.PickerPageComponent),
        title: 'What should we play?',
        data: { back: '/play' },
      },
      {
        path: 'plays/:id',
        loadComponent: () => import('./plays/play-page/play-page').then(m => m.PlayPageComponent),
        title: 'Play',
        data: { back: '/play' },
      },
      {
        path: 'plays/compare/:a/:b',
        loadComponent: () => import('./plays/compare-page/compare-page').then(m => m.ComparePageComponent),
        title: 'Logged twice',
        data: { back: '/play' },
      },
      {
        path: 'friends',
        loadComponent: () => import('./friends/friends-page/friends-page').then(m => m.FriendsPageComponent),
        title: 'Friends',
      },
      {
        path: 'friends/want-to-play',
        loadComponent: () => import('./friends/want-to-play-page/want-to-play-page').then(m => m.WantToPlayPageComponent),
        title: 'Want to Play together',
        data: { back: '/friends' },
      },
      {
        path: 'friends/:id',
        loadComponent: () => import('./friends/friend-page/friend-page').then(m => m.FriendPageComponent),
        title: 'Friend',
        data: { back: '/friends' },
      },
      {
        path: 'stats',
        loadComponent: () => import('./stats/stats-page/stats-page').then(m => m.StatsPageComponent),
        title: 'Stats',
      },
      {
        path: 'stats/history',
        loadComponent: () => import('./stats/history-page/history-page').then(m => m.HistoryPageComponent),
        title: 'History',
      },
      {
        path: 'stats/games/p/:id',
        loadComponent: () => import('./stats/game-stats-page/game-stats-page').then(m => m.GameStatsPageComponent),
        title: 'Game stats',
        data: { back: '/stats' },
      },
      {
        path: 'stats/games/:bggId',
        loadComponent: () => import('./stats/game-stats-page/game-stats-page').then(m => m.GameStatsPageComponent),
        title: 'Game stats',
        data: { back: '/stats' },
      },
      {
        path: 'guests',
        loadComponent: () => import('./plays/guests-page/guests-page').then(m => m.GuestsPageComponent),
        title: 'Guests',
      },
      // In here, because the frame's own empty path would otherwise match '/' first.
      { path: '', redirectTo: '/play', pathMatch: 'full' },
    ],
  },
  { path: 'home', redirectTo: '/play', pathMatch: 'full' },
  { path: '**', redirectTo: '/play' }
];
