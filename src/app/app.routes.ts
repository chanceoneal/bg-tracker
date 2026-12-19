import { Routes } from '@angular/router';
import { authGuard } from './services/auth.guard';
import { ShellComponent } from './shell/shell';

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
        loadComponent: () => import('./games/games-placeholder').then(m => m.GamesPlaceholder),
        title: 'Games',
      },
      // In here, because the frame's own empty path would otherwise match '/' first.
      { path: '', redirectTo: '/games', pathMatch: 'full' },
    ],
  },
  { path: 'home', redirectTo: '/games', pathMatch: 'full' },
  { path: '**', redirectTo: '/games' }
];
