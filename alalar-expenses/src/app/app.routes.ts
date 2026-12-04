import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { AuthService } from './core/services/auth.service';

const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isAuthenticated() ? true : router.createUrlTree(['/login']);
};

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/login/login.component').then(m => m.LoginComponent)
  },
  {
    path: 'expenses',
    canActivate: [authGuard],
    loadComponent: () => import('./features/expenses/expense-list.component').then(m => m.ExpenseListComponent)
  },
  {
    path: 'expenses/new',
    canActivate: [authGuard],
    loadComponent: () => import('./features/expenses/expense-detail.component').then(m => m.ExpenseDetailComponent)
  },
  {
    path: 'expenses/:uuid',
    canActivate: [authGuard],
    loadComponent: () => import('./features/expenses/expense-detail.component').then(m => m.ExpenseDetailComponent)
  },
  { path: '', redirectTo: 'expenses', pathMatch: 'full' },
  { path: '**', redirectTo: 'expenses' }
];
