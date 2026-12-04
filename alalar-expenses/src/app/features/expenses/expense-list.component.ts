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
  styleUrl: './expense-list.component.css'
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
