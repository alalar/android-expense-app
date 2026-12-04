import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Expense, ExpenseCategory } from '../models/expense.model';

@Injectable({ providedIn: 'root' })
export class GoogleWorkspaceService {
  private http = inject(HttpClient);

  private readonly driveApi = 'https://www.googleapis.com/drive/v3/files';
  private readonly driveUploadApi = 'https://www.googleapis.com/upload/drive/v3/files';
  private readonly sheetsApi = 'https://sheets.googleapis.com/v4/spreadsheets';
  private readonly appFolderName = 'AlalarExpensesApp';
  private readonly sheetFileName = 'AlalarExpenses_Registro';

  private headers(token: string) {
    return new HttpHeaders().set('Authorization', `Bearer ${token}`);
  }
  
  
  async eliminarGastoCompleto(gasto: Expense, token: string): Promise<void> {
    // 1. Eliminar foto en Drive si existe
    if (gasto.driveFileId) {
      await this.eliminarArchivoDrive(gasto.driveFileId, token);
    }

    // 2. Buscar el Google Sheet y borrar la fila correspondiente al UUID
    const rootId = await this.findId(this.appFolderName, 'root', 'application/vnd.google-apps.folder', token);
    if (!rootId) return;

    const sheetId = await this.findId(this.sheetFileName, rootId, 'application/vnd.google-apps.spreadsheet', token);
    if (!sheetId) return;

    await this.eliminarFilaSheetPorUuid(sheetId, gasto.uuid, token);
  }

  async sincronizarGasto(gasto: Expense, fotoBlob: Blob | null, token: string): Promise<string | undefined> {
    const [year, month] = gasto.fecha.split('-');

    // 1. Estructura AlalarExpensesApp \ Año \ Mes
    const rootId = await this.getOrCreateFolder(this.appFolderName, 'root', token);
    const yearId = await this.getOrCreateFolder(year, rootId, token);
    const monthId = await this.getOrCreateFolder(month, yearId, token);

    // 2. Si hay foto nueva, subirla (y borrar la anterior si existía)
    let fileId = gasto.driveFileId;
    if (fotoBlob && gasto.nombreArchivo) {
      if (fileId) {
        await this.eliminarArchivoDrive(fileId, token);
      }
      fileId = await this.subirFoto(fotoBlob, gasto.nombreArchivo, monthId, token);
    }

    // 3. Buscar o crear el Google Sheet y hacer Upsert (Insertar o Actualizar) por UUID
    const sheetId = await this.getOrCreateSheet(rootId, token);
    await this.upsertFilaSheet(sheetId, { ...gasto, driveFileId: fileId }, token);

    return fileId;
  }

  async descargarTodosDesdeSheet(token: string): Promise<Expense[]> {
    const rootId = await this.findId(this.appFolderName, 'root', 'application/vnd.google-apps.folder', token);
    if (!rootId) return [];

    const sheetId = await this.findId(this.sheetFileName, rootId, 'application/vnd.google-apps.spreadsheet', token);
    if (!sheetId) return [];

    const res: any = await firstValueFrom(
      this.http.get(`${this.sheetsApi}/${sheetId}/values/A2:L`, { headers: this.headers(token) })
    );

    if (!res.values) return [];

    return res.values
      .filter((r: any[]) => r.length >= 8)
      .map((r: any[]) => ({
        uuid: r[0],
        fecha: r[1],
        hora: r[2],
        lugar: r[3] || '',
        tipoGasto: (r[4] as ExpenseCategory) || 'OTHER',
        gastoTotal: parseFloat(String(r[5]).replace(',', '.')) || 0,
        impuestos: parseFloat(String(r[6]).replace(',', '.')) || 0,
        personasDividir: parseInt(r[7], 10) || 1,
        // r[8] es Por Persona
        notas: r[9] || '',
        nombreArchivo: r[10] || '',
        driveFileId: r[11] || '',
        sincronizado: 1
      }));
  }

  async obtenerUrlImagen(driveFileId: string, token: string): Promise<string> {
    const blob = await firstValueFrom(
      this.http.get(`${this.driveApi}/${driveFileId}?alt=media`, {
        headers: this.headers(token),
        responseType: 'blob'
      })
    );
    return URL.createObjectURL(blob);
  }

  // --- Métodos Privados ---

  private async upsertFilaSheet(sheetId: string, gasto: Expense, token: string): Promise<void> {
    // Leer columna A (UUIDs) para comprobar si el gasto ya existe
    const colARes: any = await firstValueFrom(
      this.http.get(`${this.sheetsApi}/${sheetId}/values/A:A`, { headers: this.headers(token) })
    );

    const rows: string[][] = colARes.values || [];
    const rowIndex = rows.findIndex(r => r[0] === gasto.uuid); // 0-based (fila 0 = encabezados)

    const porPersona = gasto.personasDividir > 0
      ? +(gasto.gastoTotal / gasto.personasDividir).toFixed(2)
      : gasto.gastoTotal;

    const rowValues = [[
      gasto.uuid,
      gasto.fecha,
      gasto.hora,
      gasto.lugar || '',
      gasto.tipoGasto,
      gasto.gastoTotal,
      gasto.impuestos ?? 0,
      gasto.personasDividir,
      porPersona,
      gasto.notas || '',
      gasto.nombreArchivo || '',
      gasto.driveFileId || ''
    ]];

    if (rowIndex > 0) {
      // Actualizar fila existente (rowIndex + 1 porque Sheets empieza en 1)
      const sheetRowNumber = rowIndex + 1;
      await firstValueFrom(
        this.http.put(
          `${this.sheetsApi}/${sheetId}/values/A${sheetRowNumber}:L${sheetRowNumber}?valueInputOption=USER_ENTERED`,
          { values: rowValues },
          { headers: this.headers(token) }
        )
      );
    } else {
      // Insertar nueva fila al final
      await firstValueFrom(
        this.http.post(
          `${this.sheetsApi}/${sheetId}/values/A:L:append?valueInputOption=USER_ENTERED`,
          { values: rowValues },
          { headers: this.headers(token) }
        )
      );
    }
  }

  private async findId(name: string, parentId: string, mimeType: string, token: string): Promise<string | null> {
    const q = encodeURIComponent(`name='${name}' and '${parentId}' in parents and mimeType='${mimeType}' and trashed=false`);
    const res: any = await firstValueFrom(
      this.http.get(`${this.driveApi}?q=${q}&fields=files(id)`, { headers: this.headers(token) })
    );
    return res.files?.length ? res.files[0].id : null;
  }

  private async getOrCreateFolder(name: string, parentId: string, token: string): Promise<string> {
    const existing = await this.findId(name, parentId, 'application/vnd.google-apps.folder', token);
    if (existing) return existing;

    const res: any = await firstValueFrom(
      this.http.post(
        this.driveApi,
        { name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] },
        { headers: this.headers(token) }
      )
    );
    return res.id;
  }

  private async getOrCreateSheet(parentId: string, token: string): Promise<string> {
    const existing = await this.findId(this.sheetFileName, parentId, 'application/vnd.google-apps.spreadsheet', token);
    if (existing) return existing;

    const res: any = await firstValueFrom(
      this.http.post(
        this.driveApi,
        { name: this.sheetFileName, mimeType: 'application/vnd.google-apps.spreadsheet', parents: [parentId] },
        { headers: this.headers(token) }
      )
    );

    const headers = [[
      'UUID',
      'Fecha',
      'Hora',
      'Lugar',
      'Categoria',
      'Total',
      'Impuestos',
      'Personas',
      'Por Persona',
      'Notas',
      'Archivo',
      'DriveFileId'
    ]];

    await firstValueFrom(
      this.http.put(
        `${this.sheetsApi}/${res.id}/values/A1:L1?valueInputOption=USER_ENTERED`,
        { values: headers },
        { headers: this.headers(token) }
      )
    );

    return res.id;
  }

  private async subirFoto(blob: Blob, name: string, folderId: string, token: string): Promise<string> {
    const formData = new FormData();
    formData.append('metadata', new Blob([JSON.stringify({ name, parents: [folderId] })], { type: 'application/json' }));
    formData.append('file', blob);

    const res: any = await firstValueFrom(
      this.http.post(`${this.driveUploadApi}?uploadType=multipart&fields=id`, formData, { headers: this.headers(token) })
    );
    return res.id;
  }

  private async eliminarArchivoDrive(fileId: string, token: string): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(`${this.driveApi}/${fileId}`, { headers: this.headers(token) }));
    } catch {
      // Ignorar si ya fue borrado manualmente
    }
  }

  private async eliminarFilaSheetPorUuid(sheetId: string, uuid: string, token: string): Promise<void> {
    const colARes: any = await firstValueFrom(
      this.http.get(`${this.sheetsApi}/${sheetId}/values/A:A`, { headers: this.headers(token) })
    );

    const rows: string[][] = colARes.values || [];
    const rowIndex = rows.findIndex(r => r[0] === uuid); // 0-based (0 = cabecera)
    if (rowIndex <= 0) return;

    const numericSheetId = await this.obtenerNumericSheetId(sheetId, token);

    await firstValueFrom(
      this.http.post(
        `${this.sheetsApi}/${sheetId}:batchUpdate`,
        {
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: numericSheetId,
                  dimension: 'ROWS',
                  startIndex: rowIndex,
                  endIndex: rowIndex + 1
                }
              }
            }
          ]
        },
        { headers: this.headers(token) }
      )
    );
  }

  private async obtenerNumericSheetId(spreadsheetId: string, token: string): Promise<number> {
    const meta: any = await firstValueFrom(
      this.http.get(`${this.sheetsApi}/${spreadsheetId}?fields=sheets.properties.sheetId`, {
        headers: this.headers(token)
      })
    );
    return meta.sheets?.[0]?.properties?.sheetId ?? 0;
  }


  
}
