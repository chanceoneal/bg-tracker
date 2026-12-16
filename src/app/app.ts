import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeToggleComponent } from "./theme-toggle/theme-toggle";
import { SidebarComponent } from "./sidebar/sidebar";
import { AuthService } from './services/auth.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ThemeToggleComponent, SidebarComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly title = signal('bg-tracker');
  protected readonly authService = inject(AuthService);
}
