import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ExpenseCategory } from '../models/expense.model';

export interface ParsedReceipt {
  fecha?: string | null;
  hora?: string | null;
  lugar?: string | null;
  gastoTotal?: number | null;
  impuestos?: number | null;
  tipoGasto?: ExpenseCategory | null;
  notas?: string | null;
}

interface GeminiRawReceipt {
  Merchant?: string | null;
  Date?: string | null;
  Time?: string | null;
  TotalAmount?: number | null;
  TaxAmount?: number | null;
  Currency?: string | null;
  Category?: string | null;
  Notes?: string | null;
}

interface DailyUsage {
  date: string; // YYYY-MM-DD
  count: number;
}

@Injectable({ providedIn: 'root' })
export class GeminiAiService {
  private http = inject(HttpClient);

  // ==========================================
  // CONFIGURACIÓN FÁCIL DE ACTUALIZAR
  // ==========================================
  private readonly MAX_FREE_PHOTOS_PER_DAY = 25;
  private readonly DEFAULT_GEMINI_API_KEY = 'AIzaSyDUR5qxwIE21Sei-vg857T-VAHdffAgk60';
  // ==========================================

  private readonly storageKey = 'gemini_custom_api_key';
  private readonly usageStorageKey = 'gemini_daily_free_usage';
  private readonly driveConfigFileName = 'gemini_user_config.json';

  private readonly subdomain = 'generativelanguage';
  private readonly domain = 'googleapis.com';
  private readonly path = '/v1beta/models/gemini-3.5-flash-lite:generateContent';

  // Signals de estado
  readonly isAnalyzing = signal(false);
  readonly hasCustomApiKey = signal(!!localStorage.getItem(this.storageKey));
  readonly freePhotosUsedToday = signal(this.getTodayUsageCount());

  // Signals computadas para controlar la UI de forma reactiva
  readonly remainingFreePhotos = computed(() =>
    Math.max(0, this.MAX_FREE_PHOTOS_PER_DAY - this.freePhotosUsedToday())
  );

  readonly isFreeLimitReached = computed(() =>
    !this.hasCustomApiKey() && this.freePhotosUsedToday() >= this.MAX_FREE_PHOTOS_PER_DAY
  );

  readonly canAnalyze = computed(() =>
    this.hasCustomApiKey() || this.freePhotosUsedToday() < this.MAX_FREE_PHOTOS_PER_DAY
  );

  // --- GESTIÓN DE CLAVES ---

  getCustomApiKey(): string {
    return localStorage.getItem(this.storageKey) || '';
  }

  private getActiveApiKey(): string | null {
    const customKey = this.getCustomApiKey();
    if (customKey) return customKey;

    if (this.freePhotosUsedToday() < this.MAX_FREE_PHOTOS_PER_DAY) {
      return this.DEFAULT_GEMINI_API_KEY;
    }

    return null;
  }

  /**
   * Guarda o borra la clave personalizada.
   * Si se pasa driveAccessToken, también la respalda/borra en Google Drive (appDataFolder).
   */
  async setCustomApiKey(key: string, driveAccessToken?: string): Promise<void> {
    const clean = key.trim();

    if (clean) {
      localStorage.setItem(this.storageKey, clean);
      this.hasCustomApiKey.set(true);
    } else {
      // Al borrar la clave vuelve al comportamiento por defecto
      localStorage.removeItem(this.storageKey);
      this.hasCustomApiKey.set(false);
      // Refrescamos el contador de hoy (mantiene el límite diario normal)
      this.freePhotosUsedToday.set(this.getTodayUsageCount());
    }

    if (driveAccessToken) {
      await this.syncKeyWithDrive(clean, driveAccessToken);
    }
  }

  // --- CONTROL DE LÍMITE DIARIO ---

  private getTodayDateString(): string {
    return new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  }

  private getTodayUsageCount(): number {
    try {
      const raw = localStorage.getItem(this.usageStorageKey);
      if (!raw) return 0;

      const parsed: DailyUsage = JSON.parse(raw);
      if (parsed.date !== this.getTodayDateString()) {
        // Es un día nuevo, reiniciar contador
        this.saveTodayUsageCount(0);
        return 0;
      }
      return parsed.count || 0;
    } catch {
      return 0;
    }
  }

  private saveTodayUsageCount(count: number): void {
    const usage: DailyUsage = {
      date: this.getTodayDateString(),
      count
    };
    localStorage.setItem(this.usageStorageKey, JSON.stringify(usage));
    this.freePhotosUsedToday.set(count);
  }

  private incrementFreeUsage(): void {
    const current = this.getTodayUsageCount();
    this.saveTodayUsageCount(current + 1);
  }

  // --- ANÁLISIS CON GEMINI ---

  async analyzeReceipt(imageBlob: Blob, lang: string = 'es'): Promise<ParsedReceipt | null> {
    const apiKey = this.getActiveApiKey();

    if (!apiKey) {
      console.warn('Límite diario de fotos gratuitas alcanzado y sin clave personalizada.');
      return null;
    }

    const usingDefaultKey = !this.hasCustomApiKey();
    this.isAnalyzing.set(true);

    try {
      const base64Image = await this.blobToBase64(imageBlob);
      const url = `https://${this.subdomain}.${this.domain}${this.path}?key=${apiKey}`;
      const languageName = lang === 'en' ? 'English' : 'Spanish';

      const prompt = `
        Analyze this receipt image and extract the expense details as JSON.
        - Merchant: name of the store or vendor.
        - Date: date of the receipt in ISO format (YYYY-MM-DD).
        - Time: Time of the receipt in ISO format (HH:mm).
        - TotalAmount: total amount paid (number).
        - TaxAmount: tax/VAT amount if visible, otherwise 0 (number).
        - Currency: 3-letter ISO currency code (e.g., EUR, USD).
        - Category: MUST be strictly one of these exact English values: Food, Parking, Flight, Hotel, Transport, Other.
        - Notes: brief summary of the purchased items written in ${languageName}.
      `;

      const payload = {
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: imageBlob.type || 'image/jpeg',
                  data: base64Image
                }
              }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1
        }
      };

      const response: any = await firstValueFrom(this.http.post(url, payload));
      const rawJson = response?.candidates?.[0]?.content?.parts?.[0]?.text;

      if (!rawJson) return null;

      // Solo descontamos del cupo gratuito si el análisis fue exitoso y usó la clave por defecto
      if (usingDefaultKey) {
        this.incrementFreeUsage();
      }

      const data = JSON.parse(rawJson) as GeminiRawReceipt;
      return this.mapToParsedReceipt(data);
    } catch (error) {
      console.error('Error al analizar el ticket con Gemini:', error);
      return null;
    } finally {
      this.isAnalyzing.set(false);
    }
  }

  // --- SINCRONIZACIÓN OPCIONAL EN GOOGLE DRIVE (appDataFolder) ---

  /**
   * Llama a este método al iniciar sesión con Google para recuperar la clave si el usuario cambia de móvil
   */
  async loadKeyFromDrive(accessToken: string): Promise<void> {
    try {
      const headers = new HttpHeaders({ Authorization: `Bearer ${accessToken}` });
      const baseDriveUrl = 'https://www.googleapis.com/drive/v3/files';
      const searchUrl = baseDriveUrl + "?q=name='" + this.driveConfigFileName + "' and trashed=false&fields=files(id)";
      const res: any = await firstValueFrom(this.http.get(searchUrl, { headers }));

      const fileId = res?.files?.[0]?.id;
      if (!fileId) return;


      const fileUrl = `https://googleapis.com{fileId}?alt=media`;
      const content: any = await firstValueFrom(this.http.get(fileUrl, { headers }));

      if (content?.apiKey) {
        localStorage.setItem(this.storageKey, content.apiKey);
        this.hasCustomApiKey.set(true);
      }
    } catch (e) {
      console.error('No se pudo cargar la API Key desde Drive:', e);
    }
  }

  private async syncKeyWithDrive(apiKey: string, accessToken: string): Promise<void> {
    try {
      const headers = new HttpHeaders({ Authorization: `Bearer ${accessToken}` });
      const searchUrl = `https://googleapis.com{this.driveConfigFileName}'&fields=files(id)`;
      const res: any = await firstValueFrom(this.http.get(searchUrl, { headers }));
      const existingFileId = res?.files?.[0]?.id;

      // Si el usuario borró la clave, eliminamos el archivo en Drive
      if (!apiKey) {
        if (existingFileId) {
          await firstValueFrom(
            this.http.delete(`https://googleapis.com{existingFileId}`, { headers })
          );
        }
        return;
      }

      const fileContent = JSON.stringify({ apiKey });

      if (existingFileId) {
        // Actualizar archivo existente
        await firstValueFrom(
          this.http.patch(
            `https://googleapis.com{existingFileId}?uploadType=media`,
            fileContent,
            { headers: headers.set('Content-Type', 'application/json') }
          )
        );
      } else {
        // Crear nuevo archivo en appDataFolder
        const metadata = {
          name: this.driveConfigFileName,
          parents: ['appDataFolder']
        };
        const boundary = '-------314159265358979323846';
        const multipartBody =
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
          `${fileContent}\r\n--${boundary}--`;

        await firstValueFrom(
          this.http.post(
            'https://googleapis.com',
            multipartBody,
            { headers: headers.set('Content-Type', `multipart/related; boundary=${boundary}`) }
          )
        );
      }
    } catch (e) {
      console.error('Error sincronizando API Key en Drive:', e);
    }
  }

  // --- HELPERS ---

  private mapToParsedReceipt(data: GeminiRawReceipt): ParsedReceipt {
    return {
      fecha: data.Date ?? null,
      hora: data.Time ?? null,
      lugar: data.Merchant ?? null,
      gastoTotal: data.TotalAmount ?? null,
      impuestos: data.TaxAmount ?? 0,
      tipoGasto: this.mapCategory(data.Category),
      notas: data.Notes ?? null
    };
  }
  private mapCategory(category?: string | null): ExpenseCategory {
    if (!category) return 'OTHER';
    const upper = category.trim().toUpperCase();
    const validCategories: ExpenseCategory[] = ['FOOD', 'PARKING', 'FLIGHT', 'HOTEL', 'TRANSPORT', 'OTHER'];
    return validCategories.includes(upper as ExpenseCategory) ? (upper as ExpenseCategory) : 'OTHER';
  }
  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
}