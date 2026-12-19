import { Routes } from '@angular/router';
import { LoginComponent } from './login/login';
import { RegisterComponent } from './register/register';
import { GamesPlaceholder } from './games/games-placeholder';
import { authGuard } from './services/auth.guard';
import { ShellComponent } from './shell/shell';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, title: 'Log in' },
  { path: 'register', component: RegisterComponent, title: 'Create account' },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: 'games', component: GamesPlaceholder, title: 'Games' },
      // In here, because the frame's own empty path would otherwise match '/' first.
      { path: '', redirectTo: '/games', pathMatch: 'full' },
    ],
  },
  { path: 'home', redirectTo: '/games', pathMatch: 'full' },
  { path: '**', redirectTo: '/games' }
];
