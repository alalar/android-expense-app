import { Injectable, signal } from '@angular/core';
import Dexie, { Table } from 'dexie';
import { Expense, PendingPhoto } from '../models/expense.model';

@Injectable({ providedIn: 'root' })
export class LocalDbService extends Dexie {
  private gastosTable!: Table<Expense, string>;
  private fotosPendientesTable!: Table<PendingPhoto, string>;

  // Signal reactiva con todos los gastos locales
  readonly expenses = signal<Expense[]>([]);

  constructor() {
    super('AlalarExpensesDB');
    this.version(1).stores({
      gastos: 'uuid, fecha, tipoGasto, sincronizado',
      fotosPendientes: 'uuid'
    });

    this.gastosTable = this.table('gastos');
    this.fotosPendientesTable = this.table('fotosPendientes');
    this.cargarEnMemoria();
  }

  async cargarEnMemoria(): Promise<void> {
    const todos = await this.gastosTable.toArray();
    // Ordenar por fecha y hora descendente
    todos.sort((a, b) => `${b.fecha}T${b.hora}`.localeCompare(`${a.fecha}T${a.hora}`));
    this.expenses.set(todos);
  }

  async guardarGasto(gasto: Expense, fotoBlob?: Blob | null): Promise<void> {
    await this.gastosTable.put(gasto);
    if (fotoBlob) {
      await this.fotosPendientesTable.put({ uuid: gasto.uuid, blob: fotoBlob });
    }
    await this.cargarEnMemoria();
  }

  async marcarSincronizado(uuid: string, driveFileId?: string): Promise<void> {
    await this.gastosTable.update(uuid, {
      sincronizado: 1,
      ...(driveFileId ? { driveFileId } : {})
    });
    // Eliminar la foto temporal del dispositivo para liberar espacio
    await this.fotosPendientesTable.delete(uuid);
    await this.cargarEnMemoria();
  }

  async obtenerFotoPendiente(uuid: string): Promise<Blob | undefined> {
    const item = await this.fotosPendientesTable.get(uuid);
    return item?.blob;
  }

  async fusionarDesdeNube(gastosNube: Expense[]): Promise<void> {
    // Mantiene los que estén pendientes (sincronizado === 0) y actualiza/inserta los de Google Sheets
    const pendientes = await this.gastosTable.where('sincronizado').equals(0).toArray();
    const pendientesUuids = new Set(pendientes.map(p => p.uuid));

    const paraActualizar = gastosNube.filter(g => !pendientesUuids.has(g.uuid));
    await this.gastosTable.bulkPut(paraActualizar);
    await this.cargarEnMemoria();
  }

  async obtenerPorUuid(uuid: string): Promise<Expense | undefined> {
    return await this.gastosTable.get(uuid);
  }

  async eliminarGasto(uuid: string): Promise<void> {
    await this.gastosTable.delete(uuid);
    await this.fotosPendientesTable.delete(uuid);
    await this.cargarEnMemoria();
  }

}
