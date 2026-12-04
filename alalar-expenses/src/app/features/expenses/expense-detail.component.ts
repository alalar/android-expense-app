import { Component, OnDestroy, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { CurrencyPipe } from '@angular/common';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LocalDbService } from '../../core/services/local-db.service';
import { CameraService } from '../../core/services/camera.service';
import { GeminiAiService } from '../../core/services/gemini-ai.service';
import { SyncService } from '../../core/services/sync.service';
import { GoogleWorkspaceService } from '../../core/services/google-workspace.service';
import { AuthService } from '../../core/services/auth.service';
import { Expense, ExpenseCategory } from '../../core/models/expense.model';

@Component({
  selector: 'app-expense-detail',
  standalone: true,
  imports: [FormsModule, RouterLink, CurrencyPipe, TranslocoPipe],
  templateUrl: './expense-detail.component.html',
  styleUrl: './expense-detail.component.css'
})
export class ExpenseDetailComponent implements OnInit, OnDestroy {
  readonly uuid = input<string>();

  private localDb = inject(LocalDbService);
  private camera = inject(CameraService);
  private sync = inject(SyncService);
  private google = inject(GoogleWorkspaceService);
  private auth = inject(AuthService);
  private router = inject(Router);
  private transloco = inject(TranslocoService);
  gemini = inject(GeminiAiService);

  readonly categories: ExpenseCategory[] = ['FOOD', 'PARKING', 'FLIGHT', 'HOTEL', 'TRANSPORT', 'OTHER'];
  readonly isNew = computed(() => !this.uuid());

  // Signals del formulario
  readonly fecha = signal(this.todayIso());
  readonly hora = signal(this.nowTime());
  readonly lugar = signal('');
  readonly tipoGasto = signal<ExpenseCategory>('FOOD');
  readonly gastoTotal = signal<number>(0);
  readonly impuestos = signal<number>(0);
  readonly personasDividir = signal<number>(1);
  readonly notas = signal('');
  readonly nombreArchivo = signal('');
  readonly driveFileId = signal<string | undefined>(undefined);

  readonly photoPreviewUrl = signal<string | null>(null);
  readonly loadingDrivePhoto = signal(false);
  readonly saving = signal(false);
  readonly deleting = signal(false);
  readonly showDeleteModal = signal(false);
  readonly showFullImage = signal(false);

  // Signals del modal de API Key
  readonly showApiKeyModal = signal(false);
  readonly apiKeyInput = signal('');
  readonly showApiKeyText = signal(false);

  private newPhotoBlob: Blob | null = null;
  private createdObjectUrl: string | null = null;

  readonly amountPerPerson = computed(() =>
    this.personasDividir() > 0 ? this.gastoTotal() / this.personasDividir() : this.gastoTotal()
  );

  readonly isFormValid = computed(() => {
    const hasFecha = this.fecha().trim().length > 0;
    const hasHora = this.hora().trim().length > 0;
    const hasLugar = this.lugar().trim().length > 0;
    const hasTipoGasto = Boolean(this.tipoGasto());
    const hasGastoTotal = Number(this.gastoTotal()) > 0;

    return hasFecha && hasHora && hasLugar && hasTipoGasto && hasGastoTotal;
  });

  async ngOnInit() {
    // Si está online y aún no tiene clave local, intentamos recuperarla de Drive por si la guardó en otro dispositivo
    if (!this.gemini.hasCustomApiKey() && navigator.onLine) {
      this.getDriveTokenSafe().then(token => {
        if (token) this.gemini.loadKeyFromDrive(token);
      });
    }

    const existingUuid = this.uuid();
    if (!existingUuid) return;

    const gasto = await this.localDb.obtenerPorUuid(existingUuid);
    if (!gasto) return;

    this.fecha.set(gasto.fecha);
    this.hora.set(gasto.hora);
    this.lugar.set(gasto.lugar || '');
    this.tipoGasto.set(gasto.tipoGasto);
    this.gastoTotal.set(gasto.gastoTotal);
    this.impuestos.set(gasto.impuestos ?? 0);
    this.personasDividir.set(gasto.personasDividir);
    this.notas.set(gasto.notas || '');
    this.nombreArchivo.set(gasto.nombreArchivo || '');
    this.driveFileId.set(gasto.driveFileId);

    const pendingBlob = await this.localDb.obtenerFotoPendiente(gasto.uuid);
    if (pendingBlob) {
      this.setPreviewFromBlob(pendingBlob);
    } else if (gasto.driveFileId && navigator.onLine) {
      this.loadingDrivePhoto.set(true);
      try {
        const token = await this.auth.getValidAccessToken();
        const url = await this.google.obtenerUrlImagen(gasto.driveFileId, token);
        this.createdObjectUrl = url;
        this.photoPreviewUrl.set(url);
      } catch (e) {
        console.warn('No se pudo cargar la foto desde Drive:', e);
      } finally {
        this.loadingDrivePhoto.set(false);
      }
    }
  }

  ngOnDestroy(): void {
    if (this.createdObjectUrl) {
      URL.revokeObjectURL(this.createdObjectUrl);
    }
  }

  openApiKeyModal(): void {
    this.apiKeyInput.set(this.gemini.getCustomApiKey());
    this.showApiKeyText.set(false);
    this.showApiKeyModal.set(true);
  }

  closeApiKeyModal(): void {
    this.showApiKeyModal.set(false);
  }

  async saveApiKey(): Promise<void> {
    const token = await this.getDriveTokenSafe();
    await this.gemini.setCustomApiKey(this.apiKeyInput(), token);
    this.closeApiKeyModal();
  }

  async clearApiKey(): Promise<void> {
    const token = await this.getDriveTokenSafe();
    await this.gemini.setCustomApiKey('', token);
    this.apiKeyInput.set('');
    this.closeApiKeyModal();
  }

  async takePhotoAndAnalyze(): Promise<void> {
    // Siempre permitimos sacar y adjuntar la foto al gasto, aunque se haya superado el límite gratuito de IA
    const result = await this.camera.captureReceipt();
    if (!result?.blob) return;

    this.newPhotoBlob = result.blob;
    this.setPreviewFromBlob(result.blob);

    // Si superó las fotos gratuitas diarias y no tiene clave propia, no llamamos a Gemini
    // (El aviso rojo en la UI ya le indica que pulse para configurar su clave)
    if (!this.gemini.canAnalyze()) {
      return;
    }

    const parsed = await this.gemini.analyzeReceipt(result.blob, this.transloco.getActiveLang());
    if (!parsed) return;

    if (parsed.fecha) this.fecha.set(parsed.fecha);
    if (parsed.hora) this.hora.set(parsed.hora);
    if (parsed.lugar) this.lugar.set(parsed.lugar);
    if (parsed.gastoTotal !== null && parsed.gastoTotal !== undefined) {
      this.gastoTotal.set(parsed.gastoTotal);
    }
    if (parsed.impuestos !== null && parsed.impuestos !== undefined) {
      this.impuestos.set(parsed.impuestos);
    }
    if (parsed.tipoGasto) this.tipoGasto.set(parsed.tipoGasto);
    if (parsed.notas) this.notas.set(parsed.notas);
  }

  private async getDriveTokenSafe(): Promise<string | undefined> {
    if (!navigator.onLine) return undefined;
    try {
      return await this.auth.getValidAccessToken();
    } catch {
      return undefined;
    }
  }

  private setPreviewFromBlob(blob: Blob): void {
    if (this.createdObjectUrl) {
      URL.revokeObjectURL(this.createdObjectUrl);
    }
    this.createdObjectUrl = URL.createObjectURL(blob);
    this.photoPreviewUrl.set(this.createdObjectUrl);
  }

  private todayIso(): string {
    return new Date().toISOString().split('T')[0];
  }

  private nowTime(): string {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  changePeople(delta: number): void {
    this.personasDividir.update(current => Math.max(1, current + delta));
  }
  decrementPeople(): void {
    this.personasDividir.update(v => Math.max(1, v - 1));
  }

  incrementPeople(): void {
    this.personasDividir.update(v => v + 1);
  }

  async save(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);

    try {
      const gastoUuid = this.uuid() || crypto.randomUUID();

      // Formato: Ticket_20261201_1756.jpg
      const cleanDate = this.fecha().replace(/-/g, '');
      const cleanTime = this.hora().replace(/:/g, '');
      const fileName = this.newPhotoBlob
        ? (this.nombreArchivo() || `Ticket_${cleanDate}_${cleanTime}.jpg`)
        : this.nombreArchivo();

      const expense: Expense = {
        uuid: gastoUuid,
        fecha: this.fecha(),
        hora: this.hora(),
        lugar: this.lugar().trim(),
        tipoGasto: this.tipoGasto(),
        gastoTotal: Number(this.gastoTotal()) || 0,
        impuestos: Number(this.impuestos()) || 0,
        personasDividir: Math.max(1, Number(this.personasDividir()) || 1),
        notas: this.notas().trim(),
        nombreArchivo: fileName,
        driveFileId: this.driveFileId(),
        sincronizado: 0
      };

      await this.sync.saveAndSyncExpense(expense, this.newPhotoBlob);
      await this.router.navigate(['/expenses']);
    } finally {
      this.saving.set(false);
    }
  }
  askDeleteExpense(): void {
    if (!this.uuid() || this.deleting()) return;
    this.showDeleteModal.set(true);
  }

  cancelDelete(): void {
    if (this.deleting()) return;
    this.showDeleteModal.set(false);
  }

  async confirmDelete(): Promise<void> {
    const existingUuid = this.uuid();
    if (!existingUuid || this.deleting()) return;

    this.deleting.set(true);
    try {
      const expense: Expense = {
        uuid: existingUuid,
        fecha: this.fecha(),
        hora: this.hora(),
        lugar: this.lugar().trim(),
        tipoGasto: this.tipoGasto(),
        gastoTotal: Number(this.gastoTotal()) || 0,
        impuestos: Number(this.impuestos()) || 0,
        personasDividir: Math.max(1, Number(this.personasDividir()) || 1),
        notas: this.notas().trim(),
        nombreArchivo: this.nombreArchivo(),
        driveFileId: this.driveFileId(),
        sincronizado: 0
      };

      await this.sync.deleteExpense(expense);
      this.showDeleteModal.set(false);
      await this.router.navigate(['/expenses']);
    } finally {
      this.deleting.set(false);
    }
  }




}

