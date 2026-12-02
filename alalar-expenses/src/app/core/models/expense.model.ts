export type ExpenseCategory = 'FOOD' | 'PARKING' | 'FLIGHT' | 'HOTEL' | 'TRANSPORT' | 'OTHER';

export interface Expense {
  uuid: string;               // Clave primaria (crypto.randomUUID())
  fecha: string;              // YYYY-MM-DD
  hora: string;               // HH:mm
  lugar: string;
  tipoGasto: ExpenseCategory;
  gastoTotal: number;
  impuestos: number;
  personasDividir: number;
  notas?: string;
  nombreArchivo?: string;     // Ej: Ticket_20261201_1756.jpg
  driveFileId?: string;       // ID en Google Drive
  sincronizado: 0 | 1;        // 0 = pendiente, 1 = subido a Google
}

export interface PendingPhoto {
  uuid: string;               // Mismo UUID del gasto
  blob: Blob;                 // Foto binaria temporal hasta que suba a Drive
}

export interface ExpenseFilter {
  categoria: ExpenseCategory | 'ALL';
  fechaModo: 'NONE' | 'FROM' | 'TO' | 'BETWEEN';
  fechaDesde?: string;
  fechaHasta?: string;
  cantidadModo: 'NONE' | 'GT' | 'LT' | 'BETWEEN';
  cantidadMin?: number | null;
  cantidadMax?: number | null;
}
