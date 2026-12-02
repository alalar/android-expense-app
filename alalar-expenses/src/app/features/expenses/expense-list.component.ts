import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { CurrencyPipe } from '@angular/common';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LocalDbService } from '../../core/services/local-db.service';
import { SyncService } from '../../core/services/sync.service';
import { AuthService } from '../../core/services/auth.service';
import { Expense, ExpenseCategory } from '../../core/models/expense.model';

@Component({
  selector: 'app-expense-list',
  standalone: true,
  imports: [RouterLink, FormsModule, CurrencyPipe, TranslocoPipe],
  templateUrl: './expense-list.component.html',
  styles: [`
    .top-bar { display: flex; justify-content: space-between; align-items: center; padding: 1rem; background: #1a73e8; color: white; }
    .top-actions { display: flex; gap: 0.5rem; }
    .btn-lang, .btn-icon { background: rgba(255,255,255,0.2); border: none; color: white; padding: 0.4rem 0.7rem; border-radius: 6px; cursor: pointer; font-weight: bold; }
    .filters-box { background: #fff; border-bottom: 1px solid #e0e0e0; padding: 0.8rem 1rem; }
    .filters-header { display: flex; justify-content: space-between; font-weight: 600; cursor: pointer; }
    .btn-link { background: none; border: none; color: #1a73e8; cursor: pointer; }
    .filters-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0.8rem; margin-top: 0.8rem; }
    .filter-group { display: flex; flex-direction: column; gap: 0.3rem; }
    .filter-group select, .filter-group input { padding: 0.45rem; border: 1px solid #ccc; border-radius: 6px; }
    .summary-strip { display: flex; justify-content: space-between; padding: 0.7rem 1rem; background: #eef3fc; color: #1a73e8; }
    .expense-list { padding: 0.8rem; display: flex; flex-direction: column; gap: 0.6rem; padding-bottom: 5.5rem; }
    .expense-card { display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; background: white; padding: 0.9rem; border-radius: 10px; box-shadow: 0 2px 6px rgba(0,0,0,0.06); cursor: pointer; }
    .merchant-title { font-weight: 700; color: #111; display: block; font-size: 1rem; }
    .cat-badge { font-weight: 600; color: #1a73e8; display: block; font-size: 0.85rem; }
    .date-text { font-size: 0.82rem; color: #666; }
    .notes-text { margin: 0.2rem 0 0; font-size: 0.85rem; color: #444; }
    .expense-right { display: flex; align-items: center; gap: 0.7rem; }
    .expense-amount { text-align: right; display: flex; flex-direction: column; align-items: flex-end; }
    .btn-delete-card { background: #fce8e6; color: #c5221f; border: none; border-radius: 8px; padding: 0.5rem 0.6rem; cursor: pointer; font-size: 1rem; }
    .empty-msg { text-align: center; color: #777; margin-top: 2rem; }
    .fab-add { position: fixed; bottom: 1.5rem; right: 1.5rem; background: #1a73e8; color: white; padding: 1rem 1.5rem; border-radius: 50px; text-decoration: none; font-weight: 700; box-shadow: 0 4px 14px rgba(26,115,232,0.4); font-size: 1rem; }

    /* Estilos del Modal */
    .modal-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55); display: flex; align-items: center; justify-content: center; padding: 1rem; z-index: 1000; }
    .modal-card { background: white; border-radius: 14px; padding: 1.3rem; width: 100%; max-width: 400px; box-shadow: 0 10px 30px rgba(0,0,0,0.25); display: flex; flex-direction: column; gap: 0.85rem; }
    .modal-card h3 { margin: 0; font-size: 1.15rem; color: #202124; }
    .modal-desc { margin: 0; font-size: 0.92rem; color: #5f6368; line-height: 1.4; }
    .delete-preview { background: #f8f9fa; border-radius: 8px; padding: 0.7rem; display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.9rem; color: #3c4043; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.3rem; }
    .btn-modal-cancel { background: #f1f3f4; color: #3c4043; border: none; padding: 0.6rem 1rem; border-radius: 8px; font-weight: 600; cursor: pointer; }
    .btn-modal-danger { background: #d93025; color: white; border: none; padding: 0.6rem 1.1rem; border-radius: 8px; font-weight: 600; cursor: pointer; }
  `]
})
export class ExpenseListComponent {
  private localDb = inject(LocalDbService);
  private transloco = inject(TranslocoService);
  sync = inject(SyncService);
  auth = inject(AuthService);

  readonly categories: ExpenseCategory[] = ['FOOD', 'PARKING', 'FLIGHT', 'HOTEL', 'TRANSPORT', 'OTHER'];
  readonly showFilters = signal(true);
  readonly currentLang = signal(this.transloco.getActiveLang());

  // Signals de filtros
  readonly filterCategory = signal<ExpenseCategory | 'ALL'>('ALL');
  readonly dateMode = signal<'NONE' | 'FROM' | 'TO' | 'BETWEEN'>('NONE');
  readonly dateFrom = signal('');
  readonly dateTo = signal('');
  readonly amountMode = signal<'NONE' | 'GT' | 'LT' | 'BETWEEN'>('NONE');
  readonly amountMin = signal<number | null>(null);
  readonly amountMax = signal<number | null>(null);

  // Signals del modal de borrado
  readonly expenseToDelete = signal<Expense | null>(null);
  readonly deleting = signal(false);

  readonly filteredExpenses = computed(() => {
    const cat = this.filterCategory();
    const dMode = this.dateMode();
    const dFrom = this.dateFrom();
    const dTo = this.dateTo();
    const aMode = this.amountMode();
    const aMin = this.amountMin();
    const aMax = this.amountMax();

    return this.localDb.expenses()
      .filter(item => {
        if (cat !== 'ALL' && item.tipoGasto !== cat) return false;

        if (dMode === 'FROM' && dFrom && item.fecha < dFrom) return false;
        if (dMode === 'TO' && dTo && item.fecha > dTo) return false;
        if (dMode === 'BETWEEN') {
          if (dFrom && item.fecha < dFrom) return false;
          if (dTo && item.fecha > dTo) return false;
        }

        if (aMode === 'GT' && aMin != null && item.gastoTotal < +aMin) return false;
        if (aMode === 'LT' && aMax != null && item.gastoTotal > +aMax) return false;
        if (aMode === 'BETWEEN') {
          if (aMin != null && item.gastoTotal < +aMin) return false;
          if (aMax != null && item.gastoTotal > +aMax) return false;
        }

        return true;
      })
      .slice(0, 50);
  });

  readonly totalShown = computed(() =>
    this.filteredExpenses().reduce((sum, item) => sum + (item.gastoTotal || 0), 0)
  );

  toggleLang() {
    const next = this.currentLang() === 'es' ? 'en' : 'es';
    this.transloco.setActiveLang(next);
    this.currentLang.set(next);
  }

  resetFilters(event: Event) {
    event.stopPropagation();
    this.filterCategory.set('ALL');
    this.dateMode.set('NONE');
    this.dateFrom.set('');
    this.dateTo.set('');
    this.amountMode.set('NONE');
    this.amountMin.set(null);
    this.amountMax.set(null);
  }

  askDeleteExpense(event: Event, expense: Expense): void {
    event.stopPropagation(); // Evita abrir la vista de detalle al pulsar la papelera
    this.expenseToDelete.set(expense);
  }

  cancelDelete(): void {
    if (this.deleting()) return;
    this.expenseToDelete.set(null);
  }

  async confirmDelete(): Promise<void> {
    const target = this.expenseToDelete();
    if (!target || this.deleting()) return;

    this.deleting.set(true);
    try {
      await this.sync.deleteExpense(target);
      this.expenseToDelete.set(null);
    } finally {
      this.deleting.set(false);
    }
  }
}
