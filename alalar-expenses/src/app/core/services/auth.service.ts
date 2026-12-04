import { Injectable, signal, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { SocialLogin, GoogleLoginResponseOnline } from '@capgo/capacitor-social-login';


export interface UserProfile {
  email: string;
  name: string;
  imageUrl?: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private router = inject(Router);

  // Signals reactivas del estado de sesión
  readonly currentUser = signal<UserProfile | null>(this.cargarUsuarioGuardado());
  readonly isAuthenticated = computed(() => this.currentUser() !== null);

  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private isInitialized = false;

  // Sustituye por tu Client ID de Google Cloud Console (Tipo Aplicación Web)
  private readonly WEB_CLIENT_ID = '594862732751-gh0819v9e8ejs6tsdigb6bbifdnu88u6.apps.googleusercontent.com';
  private readonly SCOPES = [
    'profile',
    'email',
    // Asegúrate de poner las URLs completas de tus scopes de Google aquí si usas Drive/Sheets/etc.
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/spreadsheets'
  ];

  constructor() {
    this.initSocialLogin();
  }

  private async initSocialLogin(): Promise<void> {
    if (this.isInitialized) return;
    
    // En @capgo/capacitor-social-login se debe inicializar tanto en Web como en Nativo
    await SocialLogin.initialize({
      google: {
        webClientId: this.WEB_CLIENT_ID,
      },
    });
    this.isInitialized = true;
  }

  async loginWithGoogle(): Promise<string> {
    await this.initSocialLogin();

    const res = await SocialLogin.login({
      provider: 'google',
      options: {
        scopes: this.SCOPES,
      },
    });

    // Verificamos que sea una respuesta online (con perfil y tokens)
    if (!('profile' in res.result)) {
      throw new Error('La respuesta de Google no incluye el perfil del usuario (modo offline).');
    }

    const result = res.result as GoogleLoginResponseOnline;
    const userProfile = result.profile;
    const token = result.accessToken?.token || '';

    const profile: UserProfile = {
      email: userProfile.email || '',
      name: userProfile.name || userProfile.givenName || userProfile.email || 'Usuario',
      imageUrl: userProfile.imageUrl || undefined
    };

    this.currentUser.set(profile);
    localStorage.setItem('alalar_user', JSON.stringify(profile));

    if (token) {
      this.guardarToken(token);
    }

    return token;
  }

  async getValidAccessToken(): Promise<string> {
    // Si tenemos token en memoria y aún le quedan más de 2 minutos de validez, lo reutilizamos
    if (this.accessToken && Date.now() < this.tokenExpiresAt - 120_000) {
      return this.accessToken;
    }

    try {
      await this.initSocialLogin();
      await SocialLogin.refresh({
        provider: 'google',
        options: {
          scopes: this.SCOPES,
        },
      });

      const auth = await SocialLogin.getAuthorizationCode({
        provider: 'google',
      });

        const newToken = auth.accessToken;
      if (!newToken) throw new Error('No se pudo refrescar el token');

      this.guardarToken(newToken);
      return newToken;
    } catch {
      // Si el refresh falla, volvemos a pedir login interactivo
      return await this.loginWithGoogle();
    }
  }

  async logout(): Promise<void> {
    try {
      await SocialLogin.logout({
        provider: 'google',
      });
    } catch {
      // Ignorar si ya estaba desconectado
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.currentUser.set(null);
    localStorage.removeItem('alalar_user');
    this.router.navigate(['/login']);
  }

  private guardarToken(token: string): void {
    this.accessToken = token;
    // Los access tokens de Google duran 3600 segundos (1 hora)
    this.tokenExpiresAt = Date.now() + 3600 * 1000;
  }

  private cargarUsuarioGuardado(): UserProfile | null {
    const raw = localStorage.getItem('alalar_user');
    return raw ? JSON.parse(raw) : null;
  }
}
