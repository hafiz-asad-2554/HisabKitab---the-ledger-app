import AsyncStorage from '@react-native-async-storage/async-storage';
import uuid from 'react-native-uuid';
import { create } from 'zustand';
import { roundMoney } from '../utils/money';
import { createJSONStorage, persist } from 'zustand/middleware';
import { isLedgerDate } from '../utils/ledgerValidation';

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────

export type PartyType = 'customer' | 'supplier';
export type BizTxType = 'income' | 'expense' | 'credit' | 'debit';

export interface BusinessParty {
  id: string;
  name: string;
  phone: string;
  party_type: PartyType;
  /** Running balance: positive = we owe them (payable), negative = they owe us (receivable) */
  balance: number;
  notes?: string;
  created_at: string;
  /** Mutation timestamp (ISO) used for Drive sync conflict resolution. */
  updated_at: string;
}

export interface BusinessTransaction {
  id: string;
  party_id: string | null;        // null = cash tx (no party)
  type: BizTxType;
  amount: number;
  category: string;               // e.g. "Sales", "Purchase", "Cash In", "Cash Out", "COGS"
  description: string;
  transaction_date: string;       // ISO date string
  created_at: string;
  /** Mutation timestamp (ISO) used for Drive sync conflict resolution. */
  updated_at: string;
}

export interface BusinessTombstone {
  entity: 'BUSINESS_PARTY' | 'BUSINESS_TRANSACTION';
  id: string;
  deleted_at: number;
}

// ─────────────────────────────────────────────
// State Interface
// ─────────────────────────────────────────────

interface BusinessState {
  parties: BusinessParty[];
  bizTransactions: BusinessTransaction[];
  businessTombstones: BusinessTombstone[];

  // Party CRUD
  addParty: (name: string, phone: string, party_type: PartyType, notes?: string) => void;
  updateParty: (id: string, data: Partial<Pick<BusinessParty, 'name' | 'phone' | 'notes' | 'party_type'>>) => void;
  deleteParty: (id: string) => void;

  // Transaction CRUD
  addBizTransaction: (
    party_id: string | null,
    type: BizTxType,
    amount: number,
    category: string,
    description: string,
    date?: string
  ) => void;
  updateBizTransaction: (
    id: string,
    data: Partial<Pick<BusinessTransaction, 'amount' | 'category' | 'description' | 'transaction_date' | 'type'>>
  ) => void;
  deleteBizTransaction: (id: string) => void;

  // Drive sync application (replaces local business data with a merged snapshot)
  replaceBusinessFromSync: (
    parties: BusinessParty[],
    bizTransactions: BusinessTransaction[],
    tombstones: BusinessTombstone[]
  ) => void;
}

// ─────────────────────────────────────────────
// Balance truth table – read this before changing the reducer
// ─────────────────────────────────────────────
// Invariant: positive balance = payable / "Dena Hai" (we owe them),
//            negative balance = receivable / "Lena Hai" (they owe us).
// Party detail groups types as: In (Jama) = income + debit,
//                               Out (Udhar) = credit + expense.
// For a CUSTOMER, money/goods going out on credit increases what they owe
// us (balance goes more negative) and money coming back in reduces it:
//   income +amount, debit +amount, credit -amount, expense -amount.
// For a SUPPLIER the direction flips, because the same "credit" is credit
// the supplier gave US and the same "payment" reduces what WE owe:
//   income -amount, debit -amount, credit +amount, expense +amount.
// The old code used one sign for both party types (credit/expense +,
// income/debit -), which was correct only for suppliers and inverted
// customer balances: a customer sale on credit showed as "Dena Hai" and
// a customer payment made the balance more negative. Balances are always
// recomputed from transactions (never hand-edited), so fixing the reducer
// fixes stored balances on the next hydration / sync.
export function recomputeBalance(
  party: Pick<BusinessParty, 'id' | 'party_type'>,
  txns: BusinessTransaction[]
): number {
  const supplier = party.party_type === 'supplier';
  return roundMoney(
    txns
      .filter(t => t.party_id === party.id)
      .reduce((acc, t) => {
        const out = t.type === 'credit' || t.type === 'expense';
        const delta = out ? t.amount : -t.amount;
        // Customer: out (credit/expense) -> receivable up -> balance down.
        // Supplier: out -> payable up -> balance up. In types are the reverse.
        return acc + (supplier ? delta : -delta);
      }, 0)
  );
}

const now = () => new Date().toISOString();
const isFinitePositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isValidDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && !Number.isNaN(Date.parse(value));

function hydrateBusinessState(persisted: unknown, current: BusinessState): BusinessState {
  const saved = persisted && typeof persisted === 'object' ? persisted as Partial<BusinessState> : {};
  const parties = Array.isArray(saved.parties)
    ? saved.parties.filter((party): party is BusinessParty =>
        Boolean(party) && typeof party.id === 'string' && party.id.length > 0 &&
        typeof party.name === 'string' && party.name.trim().length > 0 &&
        (party.party_type === 'customer' || party.party_type === 'supplier'))
    : [];
  const partyIds = new Set(parties.map(party => party.id));
  const bizTransactions = Array.isArray(saved.bizTransactions)
    ? saved.bizTransactions.filter((transaction): transaction is BusinessTransaction =>
        Boolean(transaction) && typeof transaction.id === 'string' &&
        (transaction.party_id === null || (typeof transaction.party_id === 'string' && partyIds.has(transaction.party_id))) &&
        (transaction.type === 'income' || transaction.type === 'expense' || transaction.type === 'credit' || transaction.type === 'debit') &&
        isFinitePositive(transaction.amount) && typeof transaction.category === 'string' &&
        typeof transaction.description === 'string' && isValidDate(transaction.transaction_date) && isValidDate(transaction.created_at))
    : [];
  const businessTombstones = Array.isArray(saved.businessTombstones)
    ? saved.businessTombstones.filter((t): t is BusinessTombstone =>
        Boolean(t) && (t.entity === 'BUSINESS_PARTY' || t.entity === 'BUSINESS_TRANSACTION') &&
        typeof t.id === 'string' && typeof t.deleted_at === 'number')
    : [];

  const hydratedParties = parties.map(party => ({
    ...party,
    phone: typeof party.phone === 'string' ? party.phone : '',
    notes: typeof party.notes === 'string' ? party.notes : undefined,
    created_at: isValidDate(party.created_at) ? party.created_at : now(),
    updated_at: isValidDate(party.updated_at) ? party.updated_at : party.created_at,
    balance: 0, // recomputed below, after transactions are normalised
  }));
  const hydratedTxns = bizTransactions.map(t => ({
    ...t,
    updated_at: isValidDate(t.updated_at) ? t.updated_at : t.created_at,
  }));
  return {
    ...current,
    parties: hydratedParties.map(party => ({
      ...party,
      balance: recomputeBalance(party, hydratedTxns),
    })),
    bizTransactions: hydratedTxns,
    businessTombstones,
  };
}

// ─────────────────────────────────────────────
// Store
// ─────────────────────────────────────────────
export const useBusinessStore = create<BusinessState>()(
  persist(
    (set, get) => ({
      parties: [],
      bizTransactions: [],
      businessTombstones: [],

      // ── Party CRUD ──
      addParty: (name, phone, party_type, notes) => {
        const trimmedName = name.trim();
        if (!trimmedName || (party_type !== 'customer' && party_type !== 'supplier')) return;
        set(s => ({
          parties: [
            ...s.parties,
            { id: uuid.v4() as string, name: trimmedName, phone: phone.trim(), party_type, balance: 0, notes: notes?.trim() || undefined, created_at: now(), updated_at: now() },
          ],
        }));
      },

      updateParty: (id, data) => {
        if (!id) return;
        set(s => {
          const updatedParties = s.parties.map(p => {
            if (p.id !== id) return p;
            const name = data.name === undefined ? p.name : data.name.trim();
            const party_type = data.party_type ?? p.party_type;
            if (!name || !['customer', 'supplier'].includes(party_type)) return p;
            return { ...p, name, party_type, phone: data.phone?.trim() ?? p.phone,
              notes: data.notes === undefined ? p.notes : data.notes.trim() || undefined,
              updated_at: now() };
          });
          // A party_type change flips the balance sign convention, so the
          // affected party's balance must be recomputed, not left stale.
          const changed = updatedParties.find(p => p.id === id);
          if (!changed) return s;
          return {
            parties: updatedParties.map(p =>
              p.id === id ? { ...p, balance: recomputeBalance(p, s.bizTransactions) } : p
            ),
          };
        });
      },

      deleteParty: id =>
        set(s => {
          const doomedTxns = s.bizTransactions.filter(t => t.party_id === id);
          return {
            parties: s.parties.filter(p => p.id !== id),
            bizTransactions: s.bizTransactions.filter(t => t.party_id !== id),
            businessTombstones: [
              ...s.businessTombstones,
              { entity: 'BUSINESS_PARTY' as const, id, deleted_at: Date.now() },
              ...doomedTxns.map(t => ({ entity: 'BUSINESS_TRANSACTION' as const, id: t.id, deleted_at: Date.now() })),
            ],
          };
        }),

      // ── Transaction CRUD ──
      addBizTransaction: (party_id, type, amount, category, description, date) => {
        if (!isFinitePositive(amount) || !category.trim() || !isValidDate(date ?? now())) return;
        if (party_id !== null && !get().parties.some(p => p.id === party_id)) return;
        const newTx: BusinessTransaction = {
          id: uuid.v4() as string,
          party_id,
          type,
          amount: roundMoney(amount),
          category: category.trim(),
          description: description.trim(),
          transaction_date: date ?? now(),
          created_at: now(),
          updated_at: now(),
        };
        set(s => {
          const updatedTxns = [...s.bizTransactions, newTx];
          const party = party_id ? s.parties.find(p => p.id === party_id) : undefined;
          const updatedParties = party
            ? s.parties.map(p =>
                p.id === party_id
                  ? { ...p, balance: recomputeBalance(p, updatedTxns), updated_at: now() }
                  : p
              )
            : s.parties;
          return { bizTransactions: updatedTxns, parties: updatedParties };
        });
      },

      updateBizTransaction: (id, data) => {
        set(s => {
          const existing = s.bizTransactions.find(t => t.id === id);
          if (!existing) return s;
          const amount = roundMoney(data.amount ?? existing.amount);
          const category = data.category === undefined ? existing.category : data.category.trim();
          const description = data.description === undefined ? existing.description : data.description.trim();
          const transaction_date = data.transaction_date ?? existing.transaction_date;
          const type = data.type ?? existing.type;
          if (!isFinitePositive(amount) || !category || !isLedgerDate(transaction_date) ||
              !['income', 'expense', 'credit', 'debit'].includes(type)) return s;
          const updatedTxns = s.bizTransactions.map(t =>
            t.id === id ? { ...t, type, amount, category, description, transaction_date, updated_at: now() } : t
          );
          const affectedPartyId = existing.party_id;
          const affectedParty = affectedPartyId ? s.parties.find(p => p.id === affectedPartyId) : undefined;
          const updatedParties = affectedParty
            ? s.parties.map(p =>
                p.id === affectedPartyId
                  ? { ...p, balance: recomputeBalance(p, updatedTxns) }
                  : p
              )
            : s.parties;
          return { bizTransactions: updatedTxns, parties: updatedParties };
        });
      },

      deleteBizTransaction: id => {
        set(s => {
          const tx = s.bizTransactions.find(t => t.id === id);
          if (!tx) return s;
          const updatedTxns = s.bizTransactions.filter(t => t.id !== id);
          const party = tx.party_id ? s.parties.find(p => p.id === tx.party_id) : undefined;
          const updatedParties = party
            ? s.parties.map(p =>
                p.id === tx.party_id
                  ? { ...p, balance: recomputeBalance(p, updatedTxns) }
                  : p
              )
            : s.parties;
          return {
            bizTransactions: updatedTxns,
            parties: updatedParties,
            businessTombstones: [
              ...s.businessTombstones,
              { entity: 'BUSINESS_TRANSACTION' as const, id, deleted_at: Date.now() },
            ],
          };
        });
      },

      replaceBusinessFromSync: (parties, bizTransactions, tombstones) => {
        // Balances are derived, never trusted from a snapshot.
        const withBalances = parties.map(p => ({ ...p, balance: recomputeBalance(p, bizTransactions) }));
        set({ parties: withBalances, bizTransactions, businessTombstones: tombstones });
      },
    }),
    {
      name: 'hisabkitab-business-ledger',
      storage: createJSONStorage(() => AsyncStorage),
      version: 2,
      merge: hydrateBusinessState,
    }
  )
);
