import AsyncStorage from '@react-native-async-storage/async-storage';
import uuid from 'react-native-uuid';
import { create } from 'zustand';
import { roundMoney } from '../utils/money';
import { createJSONStorage, persist } from 'zustand/middleware';
import { isLedgerDate } from '../utils/ledgerValidation';

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

export type PaymentMethod = 'cash' | 'bank' | 'credit';

export interface CapitalPool {
  id: string;
  title: string;
  total_budget: number;
  description: string;
  start_date: string;
  created_at: string;
  /** Mutation timestamp (ISO) used for Drive sync conflict resolution. */
  updated_at: string;
}

export interface CapitalExpense {
  id: string;
  pool_id: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  total_cost: number;    // validated: quantity × unit_price
  vendor_name: string;
  payment_method: PaymentMethod;
  category: string;      // e.g. "Materials", "Labour", "Equipment"
  expense_date: string;  // ISO date
  created_at: string;
  /** Mutation timestamp (ISO) used for Drive sync conflict resolution. */
  updated_at: string;
}

export interface CapitalTombstone {
  entity: 'CAPITAL_POOL' | 'CAPITAL_EXPENSE';
  id: string;
  deleted_at: number;
}

// ─────────────────────────────────────────────
// State Interface
// ─────────────────────────────────────────────

interface CapitalState {
  capitalPools: CapitalPool[];
  capitalExpenses: CapitalExpense[];
  capitalTombstones: CapitalTombstone[];

  // Pool CRUD
  addCapitalPool: (title: string, total_budget: number, description: string, start_date?: string) => string;
  updateCapitalPool: (id: string, data: Partial<Pick<CapitalPool, 'title' | 'total_budget' | 'description' | 'start_date'>>) => void;
  deleteCapitalPool: (id: string) => void;

  // Expense CRUD
  addCapitalExpense: (
    pool_id: string,
    item_name: string,
    quantity: number,
    unit_price: number,
    vendor_name: string,
    payment_method: PaymentMethod,
    category: string,
    expense_date?: string
  ) => void;
  updateCapitalExpense: (id: string, data: Partial<Omit<CapitalExpense, 'id' | 'pool_id' | 'created_at' | 'updated_at'>>) => void;
  deleteCapitalExpense: (id: string) => void;

  // Drive sync application (replaces local capital data with a merged snapshot)
  replaceCapitalFromSync: (
    pools: CapitalPool[],
    expenses: CapitalExpense[],
    tombstones: CapitalTombstone[]
  ) => void;
}

const now = () => new Date().toISOString();
const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isFinitePositive = (value: unknown): value is number => isFiniteNonNegative(value) && value > 0;
const isValidDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && !Number.isNaN(Date.parse(value));

function hydrateCapitalState(persisted: unknown, current: CapitalState): CapitalState {
  const saved = persisted && typeof persisted === 'object' ? persisted as Partial<CapitalState> : {};
  const capitalPools = Array.isArray(saved.capitalPools)
    ? saved.capitalPools.filter((pool): pool is CapitalPool =>
        Boolean(pool) && typeof pool.id === 'string' && typeof pool.title === 'string' && pool.title.trim().length > 0 &&
        isFinitePositive(pool.total_budget) && typeof pool.description === 'string' &&
        isValidDate(pool.start_date) && isValidDate(pool.created_at))
    : [];
  const poolIds = new Set(capitalPools.map(pool => pool.id));
  const capitalExpenses = Array.isArray(saved.capitalExpenses)
    ? saved.capitalExpenses.filter((expense): expense is CapitalExpense =>
        Boolean(expense) && typeof expense.id === 'string' && typeof expense.pool_id === 'string' && poolIds.has(expense.pool_id) &&
        typeof expense.item_name === 'string' && expense.item_name.trim().length > 0 &&
        isFinitePositive(expense.quantity) && isFiniteNonNegative(expense.unit_price) &&
        typeof expense.vendor_name === 'string' && (expense.payment_method === 'cash' || expense.payment_method === 'bank' || expense.payment_method === 'credit') &&
        typeof expense.category === 'string' && isValidDate(expense.expense_date) && isValidDate(expense.created_at))
    : [];
  const capitalTombstones = Array.isArray(saved.capitalTombstones)
    ? saved.capitalTombstones.filter((t): t is CapitalTombstone =>
        Boolean(t) && (t.entity === 'CAPITAL_POOL' || t.entity === 'CAPITAL_EXPENSE') &&
        typeof t.id === 'string' && typeof t.deleted_at === 'number')
    : [];
  return {
    ...current,
    capitalPools: capitalPools.map(pool => ({
      ...pool,
      updated_at: isValidDate(pool.updated_at) ? pool.updated_at : pool.created_at,
    })),
    capitalExpenses: capitalExpenses.map(expense => ({
      ...expense,
      total_cost: Number((expense.quantity * expense.unit_price).toFixed(2)),
      updated_at: isValidDate(expense.updated_at) ? expense.updated_at : expense.created_at,
    })),
    capitalTombstones,
  };
}

// ─────────────────────────────────────────────
// Store
// ─────────────────────────────────────────────
export const useCapitalStore = create<CapitalState>()(
  persist(
    (set, get) => ({
      capitalPools: [],
      capitalExpenses: [],
      capitalTombstones: [],

      // ── Pool CRUD ──
      addCapitalPool: (title, total_budget, description, start_date) => {
        if (!title.trim() || !isFinitePositive(total_budget) || !isValidDate(start_date ?? now())) return '';
        const id = uuid.v4() as string;
        set(s => ({
          capitalPools: [
            ...s.capitalPools,
            { id, title: title.trim(), total_budget: roundMoney(total_budget), description: description.trim(), start_date: start_date ?? now(), created_at: now(), updated_at: now() },
          ],
        }));
        return id;
      },

      updateCapitalPool: (id, data) => {
        if (!id) return;
        set(s => ({
          capitalPools: s.capitalPools.map(p => {
            if (p.id !== id) return p;
            const title = data.title === undefined ? p.title : data.title.trim();
            const total_budget = roundMoney(data.total_budget ?? p.total_budget);
            const start_date = data.start_date ?? p.start_date;
            return title && isFinitePositive(total_budget) && isLedgerDate(start_date)
              ? { ...p, title, total_budget, start_date, description: data.description?.trim() ?? p.description, updated_at: now() }
              : p;
          }),
        }));
      },

      deleteCapitalPool: id =>
        set(s => {
          const doomed = s.capitalExpenses.filter(e => e.pool_id === id);
          return {
            capitalPools: s.capitalPools.filter(p => p.id !== id),
            capitalExpenses: s.capitalExpenses.filter(e => e.pool_id !== id),
            capitalTombstones: [
              ...s.capitalTombstones,
              { entity: 'CAPITAL_POOL' as const, id, deleted_at: Date.now() },
              ...doomed.map(e => ({ entity: 'CAPITAL_EXPENSE' as const, id: e.id, deleted_at: Date.now() })),
            ],
          };
        }),

      // ── Expense CRUD ──
      // total_cost is enforced here as quantity × unit_price (PRD form-validation rule)
      addCapitalExpense: (pool_id, item_name, quantity, unit_price, vendor_name, payment_method, category, expense_date) => {
        if (!pool_id || !item_name.trim() || !isFinitePositive(quantity) || !isFiniteNonNegative(unit_price) ||
            !category.trim() || !isValidDate(expense_date ?? now()) ||
            !['cash', 'bank', 'credit'].includes(payment_method) || !get().capitalPools.some(pool => pool.id === pool_id)) return;
        set(s => ({
          capitalExpenses: [
            ...s.capitalExpenses,
            {
              id: uuid.v4() as string,
              pool_id,
              item_name: item_name.trim(),
              quantity,
              unit_price: roundMoney(unit_price),
              total_cost: roundMoney(quantity * roundMoney(unit_price)),
              vendor_name: vendor_name.trim(),
              payment_method,
              category: category.trim(),
              expense_date: expense_date ?? now(),
              created_at: now(),
              updated_at: now(),
            },
          ],
        }));
      },

      updateCapitalExpense: (id, data) =>
        set(s => ({
          capitalExpenses: s.capitalExpenses.map(e => {
            if (e.id !== id) return e;
            const updated = { ...e, ...data, item_name: data.item_name?.trim() ?? e.item_name, vendor_name: data.vendor_name?.trim() ?? e.vendor_name, category: data.category?.trim() ?? e.category, unit_price: roundMoney(data.unit_price ?? e.unit_price) };
            if (!updated.item_name || !updated.category || !isFinitePositive(updated.quantity) || !isFiniteNonNegative(updated.unit_price) ||
                !['cash', 'bank', 'credit'].includes(updated.payment_method) || !isLedgerDate(updated.expense_date) ||
                !Number.isFinite(updated.quantity * updated.unit_price)) return e;
            // Re-enforce total_cost on any qty/price change
            updated.total_cost = roundMoney(updated.quantity * updated.unit_price);
            return { ...updated, id: e.id, pool_id: e.pool_id, created_at: e.created_at, updated_at: now() };
          }),
        })),

      deleteCapitalExpense: id =>
        set(s => ({
          capitalExpenses: s.capitalExpenses.filter(e => e.id !== id),
          capitalTombstones: [
            ...s.capitalTombstones,
            { entity: 'CAPITAL_EXPENSE' as const, id, deleted_at: Date.now() },
          ],
        })),

      replaceCapitalFromSync: (pools, expenses, tombstones) => {
        set({ capitalPools: pools, capitalExpenses: expenses, capitalTombstones: tombstones });
      },
    }),
    {
      name: 'hisabkitab-capital-pools',
      storage: createJSONStorage(() => AsyncStorage),
      version: 2,
      merge: hydrateCapitalState,
    }
  )
);
