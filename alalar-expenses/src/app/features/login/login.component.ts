import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { AuthService } from '../../core/services/auth.service';
import { SyncService } from '../../core/services/sync.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [TranslocoPipe],
  template: `
    <div class="login-container">
      <div class="lang-switch">
        <button [class.active]="activeLang() === 'es'" (click)="setLang('es')">ES</button>
        <button [class.active]="activeLang() === 'en'" (click)="setLang('en')">EN</button>
      </div>

      <div class="card">
        <h1>{{ 'APP_NAME' | transloco }}</h1>
        <p>{{ 'LOGIN.SUBTITLE' | transloco }}</p>

        @if (isLoading()) {
          <p class="loading">{{ 'LOGIN.LOADING' | transloco }}</p>
        } @else {
          <button class="btn-google" (click)="login()">
            {{ 'LOGIN.BTN_GOOGLE' | transloco }}
          </button>
        }
      </div>
    </div>
  `,
  styles: [`
    .login-container { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; padding: 1.5rem; background: #f4f6f9; }
    .lang-switch { position: absolute; top: 1rem; right: 1rem; display: flex; gap: 0.5rem; }
    .lang-switch button { padding: 0.4rem 0.8rem; border: 1px solid #ccc; border-radius: 6px; background: white; cursor: pointer; }
    .lang-switch button.active { background: #1a73e8; color: white; border-color: #1a73e8; font-weight: bold; }
    .card { background: white; padding: 2.5rem; border-radius: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); text-align: center; max-width: 400px; width: 100%; }
    .btn-google { margin-top: 1.5rem; width: 100%; padding: 0.9rem; background: #1a73e8; color: white; border: none; border-radius: 8px; font-size: 1rem; font-weight: 600; cursor: pointer; }
    .loading { margin-top: 1.5rem; color: #1a73e8; font-weight: 500; }
  `]
})
export class LoginComponent {
  private auth = inject(AuthService);
  private sync = inject(SyncService);
  private router = inject(Router);
  private transloco = inject(TranslocoService);

  readonly isLoading = signal(false);
  readonly activeLang = signal(this.transloco.getActiveLang());

  setLang(lang: 'es' | 'en') {
    this.transloco.setActiveLang(lang);
    this.activeLang.set(lang);
    localStorage.setItem('user_lang', lang);
  }

  async login() {
    this.isLoading.set(true);
    try {
      await this.auth.loginWithGoogle();
      // Descargar gastos del Sheet por si es un dispositivo nuevo
      await this.sync.pullFromGoogleSheets();
      await this.sync.syncPendingExpenses();
      this.router.navigate(['/expenses']);
    } catch (error) {
      console.error('Error en login:', error);
    } finally {
      this.isLoading.set(false);
    }
  }
}
