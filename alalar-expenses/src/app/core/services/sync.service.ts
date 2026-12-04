import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { LocalDbService } from './local-db.service';
import { GoogleWorkspaceService } from './google-workspace.service';
import { Expense } from '../models/expense.model';

@Injectable({ providedIn: 'root' })
export class SyncService {
  private auth = inject(AuthService);
  private localDb = inject(LocalDbService);
  private google = inject(GoogleWorkspaceService);

  readonly isSyncing = signal(false);

  constructor() {
    // Reintentar subir pendientes automáticamente cuando vuelve internet
    window.addEventListener('online', () => this.syncPendingExpenses());
  }

  async saveAndSyncExpense(expense: Expense, photoBlob?: Blob | null): Promise<void> {
    // 1. Guardar siempre primero en Dexie (instantáneo y seguro offline)
    expense.sincronizado = 0;
    await this.localDb.guardarGasto(expense, photoBlob);

    // 2. Si hay conexión, intentar subir a Google Drive + Sheets en segundo plano
    if (navigator.onLine) {
      await this.syncSingleExpense(expense, photoBlob || null);
    }
  }

  async syncPendingExpenses(): Promise<void> {
    if (!navigator.onLine || !this.auth.isAuthenticated()) return;

    const pendientes = this.localDb.expenses().filter(e => e.sincronizado === 0);
    if (pendientes.length === 0) return;

    this.isSyncing.set(true);
    try {
      for (const gasto of pendientes) {
        const blob = await this.localDb.obtenerFotoPendiente(gasto.uuid);
        await this.syncSingleExpense(gasto, blob || null);
      }
    } finally {
      this.isSyncing.set(false);
    }
  }

  async pullFromGoogleSheets(): Promise<void> {
    if (!navigator.onLine || !this.auth.isAuthenticated()) return;

    this.isSyncing.set(true);
    try {
      const token = await this.auth.getValidAccessToken();
      const gastosNube = await this.google.descargarTodosDesdeSheet(token);
      await this.localDb.fusionarDesdeNube(gastosNube);
    } catch (error) {
      console.error('Error descargando desde Google Sheets:', error);
    } finally {
      this.isSyncing.set(false);
    }
  }

  async deleteExpense(expense: Expense): Promise<void> {
    // 1. Eliminar inmediatamente de la base de datos local
    await this.localDb.eliminarGasto(expense.uuid);

    // 2. Si hay conexión y sesión activa, eliminar foto en Drive y fila en Sheets
    if (navigator.onLine && this.auth.isAuthenticated()) {
      this.isSyncing.set(true);
      try {
        const token = await this.auth.getValidAccessToken();
        await this.google.eliminarGastoCompleto(expense, token);
      } catch (error) {
        console.error('Error eliminando el gasto en Google Workspace:', error);
      } finally {
        this.isSyncing.set(false);
      }
    }
  }


  private async syncSingleExpense(expense: Expense, blob: Blob | null): Promise<void> {
    try {
      const token = await this.auth.getValidAccessToken();
      const driveFileId = await this.google.sincronizarGasto(expense, blob, token);
      await this.localDb.marcarSincronizado(expense.uuid, driveFileId);
    } catch (error) {
      console.warn(`Gasto ${expense.uuid} guardado localmente; pendiente de sincronizar:`, error);
    }
  }
}
