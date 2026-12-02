import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ExpenseCategory } from '../models/expense.model';

export interface ParsedReceipt {
  fecha?: string | null;           // YYYY-MM-DD
  hora?: string | null;            // HH:mm
  lugar?: string | null;           // Merchant
  gastoTotal?: number | null;      // TotalAmount
  impuestos?: number | null;       // TaxAmount
  tipoGasto?: ExpenseCategory | null;
  notas?: string | null;           // Notes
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

@Injectable({ providedIn: 'root' })
export class GeminiAiService {
  private http = inject(HttpClient);
  private readonly storageKey = 'gemini_api_key';

  // Signals reactivas para la UI
  readonly isAnalyzing = signal(false);
  readonly hasApiKey = signal(!!localStorage.getItem('gemini_api_key'));

  private readonly subdomain = 'generativelanguage';
  private readonly domain = 'googleapis.com';
  private readonly path = '/v1beta/models/gemini-3.5-flash-lite:generateContent';

  getApiKey(): string {
    return localStorage.getItem(this.storageKey) || '';
  }

  setApiKey(key: string): void {
    const clean = key.trim();
    if (clean) {
      localStorage.setItem(this.storageKey, clean);
      this.hasApiKey.set(true);
    } else {
      localStorage.removeItem(this.storageKey);
      this.hasApiKey.set(false);
    }
  }

  async analyzeReceipt(imageBlob: Blob, lang: string = 'es'): Promise<ParsedReceipt | null> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      console.warn('API Key de Gemini no configurada.');
      return null;
    }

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

      const data = JSON.parse(rawJson) as GeminiRawReceipt;
      return this.mapToParsedReceipt(data);
    } catch (error) {
      console.error('Error al analizar el ticket con Gemini:', error);
      return null;
    } finally {
      this.isAnalyzing.set(false);
    }
  }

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
    const validCategories: ExpenseCategory[] = [
      'FOOD',
      'PARKING',
      'FLIGHT',
      'HOTEL',
      'TRANSPORT',
      'OTHER'
    ];

    return validCategories.includes(upper as ExpenseCategory)
      ? (upper as ExpenseCategory)
      : 'OTHER';
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result as string;
        resolve(dataUrl.split(',')[1]);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
}
