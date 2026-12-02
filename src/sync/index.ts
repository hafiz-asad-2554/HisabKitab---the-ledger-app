import { AppState as RNAppState } from 'react-native';
import { Contact, CropExpense, CropRecord, DeletionTombstone, Transaction, useAppStore } from '../store';
import { BusinessParty, BusinessTransaction, BusinessTombstone, recomputeBalance, useBusinessStore } from '../store/businessStore';
import { CapitalExpense, CapitalPool, CapitalTombstone, useCapitalStore } from '../store/capitalStore';
import { secureCredentials } from '../services/secure-credentials';
import { refreshNativeToken } from '../services/googleToken';
import { roundMoney } from '../utils/money';

/* ─── Merge Helpers ─── */

export function mergeTransactions(local: Transaction[], remote: Transaction[]) {
  const byId = new Map<string, Transaction>();
  [...local, ...remote].forEach(record => {
    const current = byId.get(record.transaction_id);
    if (
      !current ||
      record.client_mutation_timestamp > current.client_mutation_timestamp ||
      (record.client_mutation_timestamp === current.client_mutation_timestamp &&
        record.created_by_device > current.created_by_device)
    )
      byId.set(record.transaction_id, record);
  });
  return [...byId.values()].sort(
    (a, b) =>
      a.custom_transaction_date.localeCompare(b.custom_transaction_date) ||
      a.client_mutation_timestamp - b.client_mutation_timestamp
  );
}

export const runningBalance = (transactions: Transaction[]) =>
  roundMoney(
    mergeTransactions(transactions, []).reduce(
      (balance, item) => balance + item.given_amount - item.taken_amount,
      0
    )
  );

/**
 * Snapshot v2 covers ALL four pillars. v1 snapshots (personal/crops only)
 * are still readable: missing business/capital sections are treated as
 * "unknown", never as "empty", so syncing an old file can never wipe
 * local business/capital data.
 */
export type SnapshotV2 = {
  version: 2;
  contacts: Contact[];
  crops: CropExpense[];
  tombstones: DeletionTombstone[];
  business?: {
    parties: BusinessParty[];
    transactions: BusinessTransaction[];
    tombstones: BusinessTombstone[];
  };
  capital?: {
    pools: CapitalPool[];
    expenses: CapitalExpense[];
    tombstones: CapitalTombstone[];
  };
};

type LegacySnapshot = {
  version?: number;
  contacts?: Contact[];
  crops?: CropExpense[];
  tombstones?: DeletionTombstone[];
  business?: SnapshotV2['business'];
  capital?: SnapshotV2['capital'];
};

// Tombstones: keep the NEWEST deletion per entity/id, not whichever
// entry happens to be last in the combined array (the old bug).
const tombstoneMap = (items: DeletionTombstone[]) => {
  const map = new Map<string, DeletionTombstone>();
  items.forEach(item => {
    const key = `${item.entity}:${item.id}`;
    const current = map.get(key);
    if (!current || item.deleted_at > current.deleted_at) map.set(key, item);
  });
  return map;
};

const mergeTombstones = (a: DeletionTombstone[], b: DeletionTombstone[]) => [
  ...tombstoneMap([...a, ...b]).values(),
];

const isDeleted = (
  map: Map<string, DeletionTombstone>,
  entity: DeletionTombstone['entity'],
  id: string,
  changed = 0
) => (map.get(`${entity}:${id}`)?.deleted_at ?? -1) >= changed;

const mergeRecords = (
  a: CropRecord[],
  b: CropRecord[],
  tombstones: Map<string, DeletionTombstone>
) => {
  const records = new Map<string, CropRecord>();
  [...a, ...b].forEach(record => {
    const current = records.get(record.record_id);
    if (!current || record.client_mutation_timestamp > current.client_mutation_timestamp)
      records.set(record.record_id, record);
  });
  return [...records.values()].filter(
    record => !isDeleted(tombstones, 'CROP_RECORD', record.record_id, record.client_mutation_timestamp)
  );
};

type SimpleTombstone = { id: string; deleted_at: number };
const mergeSimpleTombstones = <T extends SimpleTombstone>(a: T[], b: T[]): T[] => {
  const map = new Map<string, T>();
  [...a, ...b].forEach(item => {
    const current = map.get(item.id);
    if (!current || item.deleted_at > current.deleted_at) map.set(item.id, item);
  });
  return [...map.values()];
};
const isSimplyDeleted = (tombstones: SimpleTombstone[], id: string, updatedAt: string) => {
  const t = tombstones.find(x => x.id === id);
  if (!t) return false;
  return t.deleted_at >= Date.parse(updatedAt);
};
const mergeByUpdatedAt = <T extends { id: string; updated_at: string }>(a: T[], b: T[]): T[] => {
  const map = new Map<string, T>();
  [...a, ...b].forEach(item => {
    const current = map.get(item.id);
    if (!current || Date.parse(item.updated_at) >= Date.parse(current.updated_at)) map.set(item.id, item);
  });
  return [...map.values()];
};

export const mergeSnapshot = (local: SnapshotV2, remote: LegacySnapshot): SnapshotV2 => {
  const tombstones = mergeTombstones(local.tombstones, remote.tombstones ?? []);
  const deleted = tombstoneMap(tombstones);
  const contacts = new Map<string, Contact>();
  [...local.contacts, ...(remote.contacts ?? [])].forEach(contact => {
    if (isDeleted(deleted, 'CONTACT', contact.person_id, Date.parse(contact.updated_at))) return;
    const current = contacts.get(contact.person_id);
    const winner =
      !current || Date.parse(contact.updated_at) >= Date.parse(current.updated_at)
        ? contact
        : current;
    contacts.set(contact.person_id, {
      ...winner,
      transactions: mergeTransactions(current?.transactions ?? [], contact.transactions).filter(
        transaction =>
          !isDeleted(
            deleted,
            'TRANSACTION',
            transaction.transaction_id,
            transaction.client_mutation_timestamp
          )
      ),
    });
  });
  const crops = new Map<string, CropExpense>();
  [...local.crops, ...(remote.crops ?? [])].forEach(crop => {
    // Old code compared the crop against created_at and then spread the
    // remote crop over the local one unconditionally, so a stale remote
    // edit overwrote a newer local edit. Winner is now by updated_at.
    const cropUpdated = Date.parse(crop.updated_at ?? crop.created_at);
    if (isDeleted(deleted, 'CROP', crop.crop_id, cropUpdated)) return;
    const current = crops.get(crop.crop_id);
    if (!current) {
      crops.set(crop.crop_id, { ...crop, records: mergeRecords([], crop.records, deleted) });
      return;
    }
    const currentUpdated = Date.parse(current.updated_at ?? current.created_at);
    const winner = cropUpdated >= currentUpdated ? crop : current;
    crops.set(crop.crop_id, {
      ...winner,
      records: mergeRecords(current.records, crop.records, deleted),
    });
  });

  // Business / capital: only merge when the remote actually carries them.
  // A v1 remote (or a corrupt file) must not erase local pillars.
  const business = remote.business
    ? (() => {
        const bizTombstones = mergeSimpleTombstones(local.business?.tombstones ?? [], remote.business.tombstones);
        const parties = mergeByUpdatedAt(local.business?.parties ?? [], remote.business.parties).filter(
          p => !isSimplyDeleted(bizTombstones, p.id, p.updated_at)
        );
        const transactions = mergeByUpdatedAt(
          local.business?.transactions ?? [],
          remote.business.transactions
        ).filter(t => {
          if (isSimplyDeleted(bizTombstones, t.id, t.updated_at)) return false;
          const party = parties.find(p => p.id === t.party_id);
          // A transaction whose party was deleted is dropped, matching
          // local cascade-delete behaviour.
          return t.party_id === null || Boolean(party);
        });
        return {
          parties: parties.map(p => ({ ...p, balance: recomputeBalance(p, transactions) })),
          transactions,
          tombstones: bizTombstones,
        };
      })()
    : local.business;

  const capital = remote.capital
    ? (() => {
        const capTombstones = mergeSimpleTombstones(local.capital?.tombstones ?? [], remote.capital.tombstones);
        const pools = mergeByUpdatedAt(local.capital?.pools ?? [], remote.capital.pools).filter(
          p => !isSimplyDeleted(capTombstones, p.id, p.updated_at)
        );
        const expenses = mergeByUpdatedAt(local.capital?.expenses ?? [], remote.capital.expenses).filter(
          e => !isSimplyDeleted(capTombstones, e.id, e.updated_at) && pools.some(p => p.id === e.pool_id)
        );
        return { pools, expenses, tombstones: capTombstones };
      })()
    : local.capital;

  return {
    version: 2,
    contacts: [...contacts.values()],
    crops: [...crops.values()],
    tombstones,
    business,
    capital,
  };
};

/* ─── Drive API Helpers ─── */

const request = async (url: string, token: string, options: RequestInit = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...options.headers },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Drive request failed (${response.status})${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return response;
};

export const driveRequest = request;

/** Verify a manually entered file ID before enabling sync on it. */
export async function verifyDriveFile(fileId: string, token: string): Promise<{ id: string; name?: string }> {
  const res = await request(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType`,
    token
  );
  return (await res.json()) as { id: string; name?: string };
}

/**
 * Create the app's own Drive backup file. Files created by the app are
 * always accessible with the drive.file scope, unlike a manually pasted
 * ID for a file the app never opened – the old setup failed with 403
 * for exactly that reason. Returns the new file ID.
 */
export async function createDriveBackupFile(token: string, snapshot: SnapshotV2): Promise<string> {
  const meta = await request('https://www.googleapis.com/drive/v3/files', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'HisabKitab-ledger.json', mimeType: 'application/json' }),
  });
  const created = (await meta.json()) as { id?: string };
  if (!created.id) throw new Error('Drive did not return a file ID for the new backup.');
  await request(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(created.id)}?uploadType=media`,
    token,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot) }
  );
  return created.id;
}

/** Delete a Drive permission. Returns the permission ID that was removed. */
export async function revokeDrivePermission(
  fileId: string,
  permissionId: string,
  token: string
): Promise<void> {
  await request(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`,
    token,
    { method: 'DELETE' }
  );
}

/** Resolve a permission ID for a legacy grant by listing permissions. */
export async function findDrivePermissionId(
  fileId: string,
  email: string,
  token: string
): Promise<string | null> {
  const res = await request(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,emailAddress)`,
    token
  );
  const data = (await res.json()) as { permissions?: Array<{ id: string; emailAddress?: string }> };
  return data.permissions?.find(p => p.emailAddress?.toLowerCase() === email.toLowerCase())?.id ?? null;
}

/* ─── Smart Delta Sync (PATCH existing, never creates duplicates) ─── */

let activeSync: Promise<boolean> | undefined;
// While a remote snapshot is being applied, store subscriptions must not
// schedule another sync. This, plus markAllSynced() being a no-op when
// nothing is pending, stops the old self-triggering auto-sync loop.
let applyingRemote = false;

const syncNow = async (): Promise<boolean> => {
  const initial = useAppStore.getState();

  if (!initial.driveFileId) {
    initial.addSyncLog('Select the Drive database file before syncing.', 'ERROR');
    return false;
  }
  let token = await secureCredentials.getDriveToken();
  if (!token) {
    initial.addSyncLog('Google sign-in is required before syncing.', 'ERROR');
    return false;
  }
  try {
    const tokenCheck = await fetch('https://www.googleapis.com/oauth2/v1/tokeninfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!tokenCheck.ok) {
      // Token expired (~1 hour). Try a silent native refresh before
      // giving up and asking the user to sign in again.
      const fresh = await refreshNativeToken();
      if (fresh) {
        token = fresh;
        await secureCredentials.setDriveToken(fresh);
      } else {
        initial.addSyncLog('Google token expired. Please sign in again.', 'ERROR');
        await secureCredentials.clearDriveToken();
        return false;
      }
    }
  } catch {
    initial.addSyncLog('Cannot verify Google token. Check internet connection.', 'ERROR');
    return false;
  }

  try {
    initial.addSyncLog('Downloading private Drive ledger snapshot.', 'PENDING');

    const download = await request(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(initial.driveFileId)}?alt=media`,
      token
    );
    const remote = (await download.json()) as LegacySnapshot;
    if (remote && typeof remote === 'object' && !Array.isArray(remote.contacts) && !Array.isArray(remote.crops)) {
      throw new Error('Drive file is not a HisabKitab snapshot. Create a new backup file instead of reusing this file.');
    }

    const appState = useAppStore.getState();
    const bizState = useBusinessStore.getState();
    const capState = useCapitalStore.getState();
    const local: SnapshotV2 = {
      version: 2,
      contacts: appState.contacts,
      crops: appState.crops,
      tombstones: appState.deletionTombstones,
      business: {
        parties: bizState.parties,
        transactions: bizState.bizTransactions,
        tombstones: bizState.businessTombstones,
      },
      capital: {
        pools: capState.capitalPools,
        expenses: capState.capitalExpenses,
        tombstones: capState.capitalTombstones,
      },
    };
    const merged = mergeSnapshot(local, remote);

    await request(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(initial.driveFileId)}?uploadType=media`,
      token,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'If-Match': download.headers.get('etag') ?? '*',
        },
        body: JSON.stringify(merged),
      }
    );

    applyingRemote = true;
    try {
      appState.replaceLedgerFromSync(merged.contacts, merged.crops, merged.tombstones);
      if (merged.business) {
        bizState.replaceBusinessFromSync(
          merged.business.parties,
          merged.business.transactions,
          merged.business.tombstones
        );
      }
      if (merged.capital) {
        capState.replaceCapitalFromSync(merged.capital.pools, merged.capital.expenses, merged.capital.tombstones);
      }
      useAppStore.getState().markAllSynced();
    } finally {
      applyingRemote = false;
    }
    useAppStore.getState().addSyncLog('Drive ledger merged and saved.', 'COMPLETE');
    return true;
  } catch (error) {
    useAppStore.getState().addSyncLog(error instanceof Error ? error.message : 'Drive sync failed.', 'ERROR');
    return false;
  }
};

/* ─── Auto-Sync Lifecycle Hooks ─── */

let autoSyncDebounce: ReturnType<typeof setTimeout> | null = null;

export function scheduleAutoSync() {
  const { autoSyncEnabled, driveFileId } = useAppStore.getState();
  if (!autoSyncEnabled || !driveFileId || applyingRemote) return;
  if (autoSyncDebounce) clearTimeout(autoSyncDebounce);
  autoSyncDebounce = setTimeout(() => {
    void SyncEngine.syncNow();
  }, 5000); // 5-second debounce
}

export function initAutoSyncListeners() {
  // Subscribe to ALL persisted stores, not just personal/crops, and
  // ignore reference changes caused by applying a remote snapshot.
  const unsubscribeApp = useAppStore.subscribe((state, prevState) => {
    if (!state.autoSyncEnabled || applyingRemote) return;
    if (state.contacts !== prevState.contacts || state.crops !== prevState.crops) {
      scheduleAutoSync();
    }
  });
  const unsubscribeBiz = useBusinessStore.subscribe((state, prevState) => {
    if (applyingRemote) return;
    if (state.parties !== prevState.parties || state.bizTransactions !== prevState.bizTransactions) {
      scheduleAutoSync();
    }
  });
  const unsubscribeCap = useCapitalStore.subscribe((state, prevState) => {
    if (applyingRemote) return;
    if (state.capitalPools !== prevState.capitalPools || state.capitalExpenses !== prevState.capitalExpenses) {
      scheduleAutoSync();
    }
  });

  const subscription = RNAppState.addEventListener('change', nextState => {
    if (nextState === 'background' || nextState === 'inactive') {
      const { autoSyncEnabled, driveFileId } = useAppStore.getState();
      if (autoSyncEnabled && driveFileId && !applyingRemote) {
        void SyncEngine.syncNow();
      }
    }
  });

  return () => {
    unsubscribeApp();
    unsubscribeBiz();
    unsubscribeCap();
    subscription.remove();
    if (autoSyncDebounce) clearTimeout(autoSyncDebounce);
  };
}

/* ─── Public Sync Engine ─── */

export const SyncEngine = {
  syncNow: () => {
    if (!activeSync)
      activeSync = syncNow().finally(() => {
        activeSync = undefined;
      });
    return activeSync;
  },
};
