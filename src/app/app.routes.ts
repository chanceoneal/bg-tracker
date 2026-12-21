import { CanMatchFn, Routes } from '@angular/router';
import { authGuard } from './services/auth.guard';
import { ShellComponent } from './shell/shell';

/** Addresses without a BoardGameGeek ID fall through to the redirect at the end. */
const hasGameId: CanMatchFn = (_route, segments) => {
  const id = segments[1].path;
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
};

// `data.back` puts a back arrow in the frame's header. Its value is where the arrow leads when the
// page was opened directly; otherwise it leads to the previous page.
export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./login/login').then(m => m.LoginComponent), title: 'Log in' },
  { path: 'register', loadComponent: () => import('./register/register').then(m => m.RegisterComponent), title: 'Create account' },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      {
        path: 'games',
        loadComponent: () => import('./games/search/search').then(m => m.SearchComponent),
        title: 'Games',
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
      // In here, because the frame's own empty path would otherwise match '/' first.
      { path: '', redirectTo: '/games', pathMatch: 'full' },
    ],
  },
  { path: 'home', redirectTo: '/games', pathMatch: 'full' },
  { path: '**', redirectTo: '/games' }
];
