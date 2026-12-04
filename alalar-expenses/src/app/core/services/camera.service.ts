import { Injectable } from '@angular/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';

export interface CapturedReceipt {
  blob: Blob;
  previewUrl: string;
  fileName: string;
}

@Injectable({ providedIn: 'root' })
export class CameraService {

  async captureReceipt(): Promise<CapturedReceipt | null> {
    try {
      const photo = await Camera.getPhoto({
        quality: 75,                 // Compresión óptima para tickets (legible y ligero)
        width: 1280,                 // Evita fotos gigantes de 12MP/48MP
        allowEditing: false,
        resultType: CameraResultType.Uri,
        source: CameraSource.Prompt  // Pregunta: Cámara o Galería
      });

      if (!photo.webPath) return null;

      const response = await fetch(photo.webPath);
      const blob = await response.blob();

      const now = new Date();
      const stamp = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0'),
        '_',
        String(now.getHours()).padStart(2, '0'),
        String(now.getMinutes()).padStart(2, '0'),
        String(now.getSeconds()).padStart(2, '0')
      ].join('');

      return {
        blob,
        previewUrl: photo.webPath,
        fileName: `Ticket_${stamp}.jpg`
      };
    } catch {
      // El usuario cerró o canceló la cámara
      return null;
    }
  }
}
