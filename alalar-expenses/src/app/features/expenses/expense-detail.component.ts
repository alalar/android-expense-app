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
  styles: [`
    .detail-header { display: flex; align-items: center; gap: 1rem; padding: 1rem; background: #1a73e8; color: white; }
    .back-btn { color: white; text-decoration: none; font-weight: 600; }
    .detail-form { padding: 1.2rem; display: flex; flex-direction: column; gap: 1rem; max-width: 600px; margin: 0 auto; }
    .photo-section { display: flex; flex-direction: column; align-items: center; gap: 0.8rem; background: #f8f9fa; padding: 1rem; border-radius: 12px; border: 1px dashed #ccc; }
    .photo-actions { display: flex; gap: 0.5rem; width: 100%; }
    .btn-camera { background: #34a853; color: white; border: none; padding: 0.8rem 1.2rem; border-radius: 8px; font-weight: 600; cursor: pointer; flex: 1; }
    .btn-key { background: #f1f3f4; color: #333; border: 1px solid #ccc; padding: 0.8rem; border-radius: 8px; font-weight: 600; cursor: pointer; }
    .key-warning { color: #d93025; font-size: 0.82rem; cursor: pointer; text-decoration: underline; text-align: center; }
    .ai-banner { color: #1a73e8; font-weight: 600; font-size: 0.9rem; }
    .receipt-preview { max-width: 100%; max-height: 280px; border-radius: 8px; object-fit: contain; }
    .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8rem; }
    .field { display: flex; flex-direction: column; gap: 0.3rem; }
    .field input, .field select { padding: 0.65rem; border: 1px solid #ccc; border-radius: 8px; font-size: 1rem; }
    .readonly-input { background: #eef3fc; color: #1a73e8; font-weight: 700; cursor: default; }
    .btn-save { margin-top: 0.5rem; padding: 1rem; background: #1a73e8; color: white; border: none; border-radius: 8px; font-size: 1.05rem; font-weight: 700; cursor: pointer; }

    /* Estilos del Modal */
    .modal-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55); display: flex; align-items: center; justify-content: center; padding: 1rem; z-index: 1000; }
    .modal-card { background: white; border-radius: 14px; padding: 1.3rem; width: 100%; max-width: 420px; box-shadow: 0 10px 30px rgba(0,0,0,0.25); display: flex; flex-direction: column; gap: 0.9rem; }
    .modal-card h3 { margin: 0; font-size: 1.15rem; color: #202124; }
    .modal-desc { margin: 0; font-size: 0.9rem; color: #5f6368; line-height: 1.4; }
    .key-input-wrapper { display: flex; gap: 0.4rem; }
    .key-input-wrapper input { flex: 1; padding: 0.65rem; border: 1px solid #ccc; border-radius: 8px; font-size: 0.95rem; font-family: monospace; }
    .btn-toggle-eye { background: #f1f3f4; border: 1px solid #ccc; border-radius: 8px; padding: 0 0.75rem; cursor: pointer; font-size: 1rem; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.3rem; flex-wrap: wrap; }
    .btn-modal-cancel { background: #f1f3f4; color: #3c4043; border: none; padding: 0.6rem 1rem; border-radius: 8px; font-weight: 600; cursor: pointer; }
    .btn-modal-save { background: #1a73e8; color: white; border: none; padding: 0.6rem 1.1rem; border-radius: 8px; font-weight: 600; cursor: pointer; }
    .btn-modal-delete { background: #fce8e6; color: #c5221f; border: none; padding: 0.6rem 0.9rem; border-radius: 8px; font-weight: 600; cursor: pointer; margin-right: auto; }
  `]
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

  // Signals del modal de API Key
  readonly showApiKeyModal = signal(false);
  readonly apiKeyInput = signal('');
  readonly showApiKeyText = signal(false);
  private captureAfterKeySave = false;

  private newPhotoBlob: Blob | null = null;
  private createdObjectUrl: string | null = null;

  readonly amountPerPerson = computed(() =>
    this.personasDividir() > 0 ? this.gastoTotal() / this.personasDividir() : this.gastoTotal()
  );

  async ngOnInit() {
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

  openApiKeyModal(captureAfter: boolean): void {
    this.captureAfterKeySave = captureAfter;
    this.apiKeyInput.set(this.gemini.getApiKey());
    this.showApiKeyText.set(false);
    this.showApiKeyModal.set(true);
  }

  closeApiKeyModal(): void {
    this.showApiKeyModal.set(false);
    this.captureAfterKeySave = false;
  }

  async saveApiKey(): Promise<void> {
    this.gemini.setApiKey(this.apiKeyInput());
    const shouldCapture = this.captureAfterKeySave;
    this.closeApiKeyModal();

    if (shouldCapture) {
      await this.executeCaptureAndAnalyze();
    }
  }

  clearApiKey(): void {
    this.gemini.setApiKey('');
    this.apiKeyInput.set('');
    this.closeApiKeyModal();
  }

  async takePhotoAndAnalyze() {
    // Si no hay API Key configurada, abrir primero el modal
    if (!this.gemini.hasApiKey()) {
      this.openApiKeyModal(true);
      return;
    }

    await this.executeCaptureAndAnalyze();
  }

  private async executeCaptureAndAnalyze() {
    const result = await this.camera.captureReceipt();
    if (!result) return;

    this.newPhotoBlob = result.blob;
    this.nombreArchivo.set(result.fileName);
    this.photoPreviewUrl.set(result.previewUrl);

    if (navigator.onLine && this.gemini.hasApiKey()) {
      const lang = this.transloco.getActiveLang();
      const parsed = await this.gemini.analyzeReceipt(result.blob, lang);
      if (parsed) {
        if (parsed.fecha) this.fecha.set(parsed.fecha);
        if (parsed.hora) this.hora.set(parsed.hora);
        if (parsed.lugar) this.lugar.set(parsed.lugar);
        if (parsed.gastoTotal != null) this.gastoTotal.set(parsed.gastoTotal);
        if (parsed.impuestos != null) this.impuestos.set(parsed.impuestos);
        if (parsed.tipoGasto) this.tipoGasto.set(parsed.tipoGasto);
        if (parsed.notas) this.notas.set(parsed.notas);
      }
    }
  }

  async save() {
    if (this.saving()) return;
    this.saving.set(true);

    try {
      const expenseUuid = this.uuid() || crypto.randomUUID();
      const expense: Expense = {
        uuid: expenseUuid,
        fecha: this.fecha(),
        hora: this.hora(),
        lugar: this.lugar().trim(),
        tipoGasto: this.tipoGasto(),
        gastoTotal: this.gastoTotal(),
        impuestos: this.impuestos(),
        personasDividir: this.personasDividir(),
        notas: this.notas().trim(),
        nombreArchivo: this.nombreArchivo() || undefined,
        driveFileId: this.driveFileId(),
        sincronizado: 0
      };

      this.sync.saveAndSyncExpense(expense, this.newPhotoBlob).catch(err =>
        console.warn('Sync en segundo plano falló:', err)
      );

      await this.router.navigate(['/expenses']);
    } finally {
      this.saving.set(false);
    }
  }

  ngOnDestroy(): void {
    if (this.createdObjectUrl) {
      URL.revokeObjectURL(this.createdObjectUrl);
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
    return new Date().toTimeString().slice(0, 5);
  }
}